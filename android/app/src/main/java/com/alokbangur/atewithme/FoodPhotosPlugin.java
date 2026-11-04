package com.alokbangur.atewithme;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Size;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.label.ImageLabel;
import com.google.mlkit.vision.label.ImageLabeler;
import com.google.mlkit.vision.label.ImageLabeling;
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Finds photos of food in the phone's photo library, entirely on the phone.
 *
 * Nothing here talks to the internet: the labelling model (ML Kit image labelling, bundled in the
 * app) runs on the device, and only the small preview of a photo the person has chosen is ever
 * handed to the web page. The page decides what to upload, and only after the person confirms.
 *
 * Permissions are asked for only when the person taps the button in the app, after the page has
 * explained why. Android 14 lets a person share only some photos ("partial access"); that is
 * handled as a normal case: the scan simply sees fewer photos.
 */
@CapacitorPlugin(
    name = "FoodPhotos",
    permissions = {
        @Permission(alias = "images", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(alias = "partial", strings = { "android.permission.READ_MEDIA_VISUAL_USER_SELECTED" }),
        @Permission(alias = "legacy", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_MEDIA_LOCATION })
    }
)
public class FoodPhotosPlugin extends Plugin {

    private static final int LABEL_SIZE = 384;
    private static final int PREVIEW_SIZE = 220;
    private static final int MAX_UPLOAD_SIZE = 2000;

    /** Words the on-device model uses for things that are food or drink. A photo's score is the highest confidence among these. */
    private static final Set<String> FOOD_LABELS = new HashSet<>(Arrays.asList(
        "Food", "Dish", "Cuisine", "Meal", "Fast food", "Junk food", "Comfort food", "Finger food", "Staple food", "Baked goods",
        "Dessert", "Drink", "Cake", "Pizza", "Salad", "Sushi", "Soup", "Bread", "Fruit", "Vegetable", "Ingredient", "Recipe",
        "Breakfast", "Brunch", "Lunch", "Dinner", "Snack", "Sandwich", "Burger", "Hamburger", "Pasta", "Cookie", "Coffee", "Tea",
        "Seafood", "Meat", "Noodle", "Rice", "Curry", "Cheese", "Chocolate", "Ice cream", "Pastry", "Pie", "Taco", "Burrito",
        "Steak", "Fried food", "Cocktail", "Beer", "Wine", "Smoothie", "Juice", "Tableware", "Platter", "Produce",
        "Natural foods", "Superfood", "Whole food", "Vegetarian food", "Leaf vegetable", "Baking", "Confectionery", "Sweetness",
        "Cooking", "Barbecue", "Grilling", "Bakery", "Doughnut", "Pancake", "Waffle", "Egg", "Sausage", "Bacon", "Dumpling", "Biryani"
    ));

    /** Labels that are only weak hints on their own (a plate or a table says little); they never decide a photo alone. */
    private static final Set<String> WEAK_LABELS = new HashSet<>(Arrays.asList("Tableware", "Platter", "Produce", "Sweetness", "Cooking", "Baking"));

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled = false;
    private volatile ImageLabeler labeler;

    // ------------------------------------------------------------------ permissions

    private boolean granted(String alias) {
        return getPermissionState(alias) == PermissionState.GRANTED;
    }

    private String access() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (granted("images")) return "full";
            if (Build.VERSION.SDK_INT >= 34 && granted("partial")) return "partial";
            return "none";
        }
        return granted("legacy") ? "full" : "none";
    }

    private boolean locationGranted() {
        return Build.VERSION.SDK_INT < 29 ? access().equals("full") : granted("location");
    }

    private JSObject statusObject() {
        JSObject o = new JSObject();
        o.put("access", access());
        o.put("location", locationGranted());
        o.put("sdk", Build.VERSION.SDK_INT);
        return o;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(statusObject());
    }

    /** Shows the system permission dialog. The page must have explained why first (see js/food-photos.js). */
    @PluginMethod
    public void requestAccess(PluginCall call) {
        if (!access().equals("none") && (locationGranted() || Build.VERSION.SDK_INT < 29)) {
            call.resolve(statusObject());
            return;
        }
        String[] aliases;
        if (Build.VERSION.SDK_INT >= 34) aliases = new String[] { "images", "partial", "location" };
        else if (Build.VERSION.SDK_INT >= 33) aliases = new String[] { "images", "location" };
        else if (Build.VERSION.SDK_INT >= 29) aliases = new String[] { "legacy", "location" };
        else aliases = new String[] { "legacy" };
        requestPermissionForAliases(aliases, call, "accessResult");
    }

    @PermissionCallback
    private void accessResult(PluginCall call) {
        call.resolve(statusObject());
    }

    // ------------------------------------------------------------------ scan

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    /**
     * Looks at recent photos, newest first, and returns the ones that look like food.
     * Options: sinceMs (only photos taken after this time), maxPhotos (how many to look at), maxResults, minScore (0..1),
     * skipIds (photo ids the person already dealt with).
     */
    @PluginMethod
    public void scan(final PluginCall call) {
        if (access().equals("none")) {
            call.reject("no_access");
            return;
        }
        final long sinceMs = call.getLong("sinceMs", 0L);
        final int maxPhotos = call.getInt("maxPhotos", 400);
        final int maxResults = call.getInt("maxResults", 60);
        final float minScore = call.getFloat("minScore", 0.6f);
        final Set<Long> skip = new HashSet<>();
        JSArray skipIds = call.getArray("skipIds");
        if (skipIds != null) {
            for (int i = 0; i < skipIds.length(); i++) {
                try { skip.add(skipIds.getLong(i)); } catch (Exception ignored) { /* a bad id is simply not skipped */ }
            }
        }
        cancelled = false;
        worker.execute(new Runnable() {
            @Override public void run() {
                try {
                    call.resolve(runScan(sinceMs, maxPhotos, maxResults, minScore, skip));
                } catch (Exception e) {
                    call.reject("scan_failed: " + e.getClass().getSimpleName());
                }
            }
        });
    }

    private ImageLabeler labeler() {
        if (labeler == null) {
            labeler = ImageLabeling.getClient(new ImageLabelerOptions.Builder().setConfidenceThreshold(0.5f).build());
        }
        return labeler;
    }

    private JSObject runScan(long sinceMs, int maxPhotos, int maxResults, float minScore, Set<Long> skip) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        String[] projection = new String[] {
            MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_TAKEN, MediaStore.Images.Media.WIDTH,
            MediaStore.Images.Media.HEIGHT, MediaStore.Images.Media.SIZE, MediaStore.Images.Media.DISPLAY_NAME,
            Build.VERSION.SDK_INT >= 29 ? MediaStore.Images.Media.RELATIVE_PATH : MediaStore.Images.Media.DATA
        };
        String selection = MediaStore.Images.Media.DATE_TAKEN + " >= ? AND " + MediaStore.Images.Media.DATE_TAKEN + " > 0";
        String[] args = new String[] { String.valueOf(sinceMs) };
        String order = MediaStore.Images.Media.DATE_TAKEN + " DESC";

        JSArray found = new JSArray();
        int looked = 0;
        boolean reachedEnd = true;
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        iso.setTimeZone(TimeZone.getTimeZone("UTC"));

        try (Cursor c = resolver.query(collection, projection, selection, args, order)) {
            if (c == null) throw new IllegalStateException("no_cursor");
            int idCol = c.getColumnIndexOrThrow(MediaStore.Images.Media._ID);
            int takenCol = c.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN);
            int wCol = c.getColumnIndexOrThrow(MediaStore.Images.Media.WIDTH);
            int hCol = c.getColumnIndexOrThrow(MediaStore.Images.Media.HEIGHT);
            int sizeCol = c.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE);
            int pathCol = c.getColumnIndexOrThrow(Build.VERSION.SDK_INT >= 29 ? MediaStore.Images.Media.RELATIVE_PATH : MediaStore.Images.Media.DATA);
            while (c.moveToNext()) {
                if (cancelled) { reachedEnd = false; break; }
                if (looked >= maxPhotos || found.length() >= maxResults) { reachedEnd = false; break; }
                long id = c.getLong(idCol);
                if (skip.contains(id)) continue;
                String path = c.getString(pathCol);
                // Screenshots, downloads and chat-app copies are rarely meals the person ate; small files are icons or stickers.
                if (path != null && (path.contains("Screenshots") || path.contains("Screenshot"))) continue;
                if (c.getInt(wCol) < 400 || c.getInt(hCol) < 400 || c.getLong(sizeCol) < 30 * 1024) continue;
                looked += 1;
                Uri uri = ContentUris.withAppendedId(collection, id);
                Bitmap bmp = loadBitmap(resolver, uri, LABEL_SIZE);
                if (bmp == null) continue;
                try {
                    float score = 0f;
                    String best = null;
                    List<ImageLabel> labels = Tasks.await(labeler().process(InputImage.fromBitmap(bmp, 0)));
                    for (ImageLabel l : labels) {
                        String t = l.getText();
                        if (FOOD_LABELS.contains(t) && !WEAK_LABELS.contains(t) && l.getConfidence() > score) {
                            score = l.getConfidence();
                            best = t;
                        }
                    }
                    if (score >= minScore) {
                        JSObject item = new JSObject();
                        item.put("id", id);
                        item.put("takenAt", iso.format(new Date(c.getLong(takenCol))));
                        item.put("takenMs", c.getLong(takenCol));
                        item.put("score", Math.round(score * 100) / 100.0);
                        item.put("label", best);
                        item.put("preview", "data:image/jpeg;base64," + toJpegBase64(scaleTo(bmp, PREVIEW_SIZE), 72));
                        float[] ll = readLocation(resolver, uri);
                        if (ll != null) { item.put("lat", ll[0]); item.put("lon", ll[1]); }
                        found.put(item);
                    }
                } finally {
                    bmp.recycle();
                }
                if (looked % 10 == 0) {
                    JSObject p = new JSObject();
                    p.put("looked", looked);
                    p.put("found", found.length());
                    notifyListeners("progress", p);
                }
            }
        }
        JSObject out = new JSObject();
        out.put("photos", found);
        out.put("looked", looked);
        out.put("complete", reachedEnd && !cancelled);
        out.put("access", access());
        return out;
    }

    // ------------------------------------------------------------------ one photo, for upload

    /** Returns one chosen photo, scaled down and turned upright, as a JPEG data URL. */
    @PluginMethod
    public void getPhoto(final PluginCall call) {
        if (access().equals("none")) {
            call.reject("no_access");
            return;
        }
        final Long id = call.getLong("id");
        if (id == null) {
            call.reject("missing_id");
            return;
        }
        final int maxSize = Math.min(call.getInt("maxSize", 1600), MAX_UPLOAD_SIZE);
        worker.execute(new Runnable() {
            @Override public void run() {
                try {
                    Uri uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
                    Bitmap bmp = loadBitmap(getContext().getContentResolver(), uri, maxSize);
                    if (bmp == null) { call.reject("unreadable"); return; }
                    JSObject o = new JSObject();
                    o.put("dataUrl", "data:image/jpeg;base64," + toJpegBase64(bmp, 85));
                    bmp.recycle();
                    call.resolve(o);
                } catch (Exception e) {
                    call.reject("photo_failed: " + e.getClass().getSimpleName());
                }
            }
        });
    }

    // ------------------------------------------------------------------ helpers

    /** Where the photo was taken, if the phone recorded it and the person allowed reading it. Android hides it unless asked for the original. */
    private float[] readLocation(ContentResolver resolver, Uri uri) {
        if (!locationGranted()) return null;
        try {
            Uri source = Build.VERSION.SDK_INT >= 29 ? MediaStore.setRequireOriginal(uri) : uri;
            try (InputStream in = resolver.openInputStream(source)) {
                if (in == null) return null;
                float[] out = new float[2];
                return new ExifInterface(in).getLatLong(out) ? out : null;
            }
        } catch (Exception e) {
            return null;   // no location, or the original could not be opened: the photo is still offered, just without a place
        }
    }

    private int orientationDegrees(ContentResolver resolver, Uri uri) {
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) return 0;
            int o = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            if (o == ExifInterface.ORIENTATION_ROTATE_90) return 90;
            if (o == ExifInterface.ORIENTATION_ROTATE_180) return 180;
            if (o == ExifInterface.ORIENTATION_ROTATE_270) return 270;
        } catch (Exception ignored) { /* treat as upright */ }
        return 0;
    }

    /** Decodes a photo no larger than maxSide on its longest side, upright. */
    private Bitmap loadBitmap(ContentResolver resolver, Uri uri, int maxSide) {
        try {
            if (Build.VERSION.SDK_INT >= 29 && maxSide <= 600) {
                return resolver.loadThumbnail(uri, new Size(maxSide, maxSide), null);   // fast, cached, already upright
            }
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream in = resolver.openInputStream(uri)) {
                if (in == null) return null;
                BitmapFactory.decodeStream(in, null, bounds);
            }
            int sample = 1;
            while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap decoded;
            try (InputStream in = resolver.openInputStream(uri)) {
                if (in == null) return null;
                decoded = BitmapFactory.decodeStream(in, null, opts);
            }
            if (decoded == null) return null;
            Bitmap upright = rotate(decoded, orientationDegrees(resolver, uri));
            return scaleTo(upright, maxSide);
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    private Bitmap rotate(Bitmap src, int degrees) {
        if (degrees == 0) return src;
        Matrix m = new Matrix();
        m.postRotate(degrees);
        Bitmap out = Bitmap.createBitmap(src, 0, 0, src.getWidth(), src.getHeight(), m, true);
        if (out != src) src.recycle();
        return out;
    }

    private Bitmap scaleTo(Bitmap src, int maxSide) {
        int longest = Math.max(src.getWidth(), src.getHeight());
        if (longest <= maxSide) return src;
        float f = (float) maxSide / longest;
        return Bitmap.createScaledBitmap(src, Math.round(src.getWidth() * f), Math.round(src.getHeight() * f), true);
    }

    private String toJpegBase64(Bitmap bmp, int quality) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, quality, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        worker.shutdownNow();
        if (labeler != null) labeler.close();
        super.handleOnDestroy();
    }
}
