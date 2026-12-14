import Capacitor
import CoreLocation
import Photos
import UIKit
import Vision

/// "Find meals in my photos" for the iPhone app: the same five calls as the Android plugin (FoodPhotosPlugin.java), so the page
/// (js/food-photos.js, js/photo-finds.js) is shared. It looks through recent photos ON THE PHONE with Apple's built-in image
/// classifier (Vision) and hands back only the ones that look like food: a small preview, when it was taken and, if the photo has
/// one, where. Nothing is uploaded while it looks and no AI service is involved. Photos that live only in iCloud are skipped
/// while looking (no network is used); a photo the person ticked is fetched in full when it is added.
@objc(FoodPhotosPlugin)
public class FoodPhotosPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FoodPhotosPlugin"
    public let jsName = "FoodPhotos"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPhoto", returnType: CAPPluginReturnPromise),
    ]

    private static let labelSize: CGFloat = 384
    private static let previewSize: CGFloat = 220
    private static let maxUploadSize = 2000

    /// Apple's classifier names (from VNClassifyImageRequest.supportedIdentifiers()) that mean prepared food or drink.
    /// Plates, bowls, restaurants, raw fruit and vegetables are left out on purpose: they say too little on their own.
    private static let foodLabels: Set<String> = [
        "food", "baked_goods", "baklava", "bread", "white_bread", "cake", "cake_regular", "birthday_cake", "wedding_cake",
        "cheesecake", "cupcake", "fruitcake", "gingerbread", "cookie", "dessert", "donut", "frozen_dessert", "ice_cream", "pastry",
        "pancake", "waffle", "pizza", "hamburger", "sandwich", "sushi", "taco", "pasta", "salad", "soup", "curry", "dumpling",
        "rice", "steak", "grilled_chicken", "meat", "meatball", "seafood", "shellfish_prepared", "fried_egg", "scrambled_eggs",
        "fries", "oatmeal", "chocolate", "candy", "cheese", "coffee", "tea_drink", "bubble_tea", "cocktail", "beer", "wine",
        "red_wine", "white_wine", "sparkling_wine", "juice",
    ]

    private let worker = DispatchQueue(label: "atewithme.foodphotos", qos: .userInitiated)
    private let stateLock = NSLock()
    private var cancelled = false

    private func isCancelled() -> Bool {
        stateLock.lock(); defer { stateLock.unlock() }
        return cancelled
    }

    private func setCancelled(_ value: Bool) {
        stateLock.lock(); cancelled = value; stateLock.unlock()
    }

    // MARK: permissions

    private func accessName(_ status: PHAuthorizationStatus) -> String {
        switch status {
        case .authorized: return "full"
        case .limited: return "partial"
        default: return "none"
        }
    }

    private func statusObject() -> JSObject {
        let access = accessName(PHPhotoLibrary.authorizationStatus(for: .readWrite))
        // The place of a photo comes with the photo itself; iOS has no separate permission for it.
        return ["access": access, "location": access != "none", "sdk": ProcessInfo.processInfo.operatingSystemVersion.majorVersion]
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        call.resolve(statusObject())
    }

    @objc func requestAccess(_ call: CAPPluginCall) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { [weak self] _ in
            guard let self = self else { return }
            call.resolve(self.statusObject())
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        setCancelled(true)
        call.resolve()
    }

    // MARK: looking

    @objc func scan(_ call: CAPPluginCall) {
        guard accessName(PHPhotoLibrary.authorizationStatus(for: .readWrite)) != "none" else {
            call.reject("no_access")
            return
        }
        let sinceMs = call.getDouble("sinceMs") ?? 0
        let maxPhotos = call.getInt("maxPhotos") ?? 400
        let maxResults = call.getInt("maxResults") ?? 60
        let minScore = Float(call.getDouble("minScore") ?? 0.6)
        let skip = Set((call.getArray("skipIds") ?? []).compactMap { $0 as? String })
        setCancelled(false)
        worker.async { [weak self] in
            guard let self = self else { return }
            call.resolve(self.runScan(sinceMs: sinceMs, maxPhotos: maxPhotos, maxResults: maxResults, minScore: minScore, skip: skip))
        }
    }

    private func runScan(sinceMs: Double, maxPhotos: Int, maxResults: Int, minScore: Float, skip: Set<String>) -> JSObject {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        options.predicate = NSPredicate(format: "mediaType == %d AND creationDate >= %@", PHAssetMediaType.image.rawValue, Date(timeIntervalSince1970: sinceMs / 1000) as NSDate)
        let assets = PHAsset.fetchAssets(with: options)
        let iso = ISO8601DateFormatter()

        var found: [JSObject] = []
        var looked = 0
        var reachedEnd = true
        let requestOptions = PHImageRequestOptions()
        requestOptions.isSynchronous = true
        requestOptions.deliveryMode = .highQualityFormat
        requestOptions.resizeMode = .fast
        requestOptions.isNetworkAccessAllowed = false

        for index in 0..<assets.count {
            if isCancelled() { reachedEnd = false; break }
            if looked >= maxPhotos || found.count >= maxResults { reachedEnd = false; break }
            let asset = assets.object(at: index)
            looked += 1
            if skip.contains(asset.localIdentifier) { continue }
            if asset.mediaSubtypes.contains(.photoScreenshot) { continue }
            if asset.pixelWidth < 400 || asset.pixelHeight < 400 { continue }
            guard let taken = asset.creationDate else { continue }

            var image: UIImage?
            autoreleasepool {
                PHImageManager.default().requestImage(
                    for: asset,
                    targetSize: CGSize(width: Self.labelSize, height: Self.labelSize),
                    contentMode: .aspectFit,
                    options: requestOptions
                ) { result, _ in image = result }
            }
            guard let small = image, let cg = small.cgImage else { continue }

            let (score, label) = foodScore(cg)
            if score >= minScore, let label = label {
                var item: JSObject = [
                    "id": asset.localIdentifier,
                    "takenAt": iso.string(from: taken),
                    "takenMs": Int(taken.timeIntervalSince1970 * 1000),
                    "score": (Double(score) * 100).rounded() / 100,
                    "label": label,
                    "preview": "data:image/jpeg;base64," + jpegBase64(scaled(small, to: Self.previewSize), quality: 0.72),
                ]
                if let place = asset.location?.coordinate, CLLocationCoordinate2DIsValid(place) {
                    item["lat"] = place.latitude
                    item["lon"] = place.longitude
                }
                found.append(item)
            }
            if looked % 10 == 0 {
                notifyListeners("progress", data: ["looked": looked, "found": found.count])
            }
        }
        notifyListeners("progress", data: ["looked": looked, "found": found.count])

        let wasCancelled = isCancelled()
        return [
            "photos": found,
            "looked": looked,
            "complete": reachedEnd && !wasCancelled,
            "access": accessName(PHPhotoLibrary.authorizationStatus(for: .readWrite)),
        ]
    }

    /// The highest confidence among the food names, and which name it was.
    private func foodScore(_ image: CGImage) -> (Float, String?) {
        let request = VNClassifyImageRequest()
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        guard (try? handler.perform([request])) != nil, let results = request.results else { return (0, nil) }
        var best: Float = 0
        var bestLabel: String?
        for observation in results where Self.foodLabels.contains(observation.identifier) && observation.confidence > best {
            best = observation.confidence
            bestLabel = observation.identifier.replacingOccurrences(of: "_", with: " ")
        }
        return (best, bestLabel)
    }

    // MARK: one photo, in full

    @objc func getPhoto(_ call: CAPPluginCall) {
        guard accessName(PHPhotoLibrary.authorizationStatus(for: .readWrite)) != "none" else {
            call.reject("no_access")
            return
        }
        guard let id = call.getString("id") else {
            call.reject("missing_id")
            return
        }
        let maxSize = min(call.getInt("maxSize") ?? 1600, Self.maxUploadSize)
        worker.async {
            let fetched = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil)
            guard let asset = fetched.firstObject else {
                call.reject("unreadable")
                return
            }
            let options = PHImageRequestOptions()
            options.isSynchronous = true
            options.deliveryMode = .highQualityFormat
            options.resizeMode = .exact
            // The person ticked this photo, so if it only lives in their iCloud it is fetched from there.
            options.isNetworkAccessAllowed = true
            var image: UIImage?
            PHImageManager.default().requestImage(
                for: asset,
                targetSize: CGSize(width: maxSize, height: maxSize),
                contentMode: .aspectFit,
                options: options
            ) { result, _ in image = result }
            guard let photo = image else {
                call.reject("unreadable")
                return
            }
            call.resolve(["dataUrl": "data:image/jpeg;base64," + self.jpegBase64(photo, quality: 0.85)])
        }
    }

    // MARK: images

    private func scaled(_ image: UIImage, to longSide: CGFloat) -> UIImage {
        let longest = max(image.size.width, image.size.height)
        guard longest > longSide else { return image }
        let ratio = longSide / longest
        let size = CGSize(width: image.size.width * ratio, height: image.size.height * ratio)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    }

    private func jpegBase64(_ image: UIImage, quality: CGFloat) -> String {
        return (image.jpegData(compressionQuality: quality) ?? Data()).base64EncodedString()
    }
}
