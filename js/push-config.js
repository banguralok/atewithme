// The public half of the key pair that lets this site send push notifications to browsers (supabase/PUSH_SETUP.md). It is meant to be
// public: the private half lives only as a secret on the send-push function. Set 2026-12-11 (the pair was made by the owner; the private half
// is only a secret on send-push). While it is empty, browsers are not offered notifications (the apps do not need it).
const AteWithMePushConfig = { vapidPublicKey: 'BEf04MxIPnqnuWa8nbvYCq8_uWk25kCwuRzwSOitMxDR1m55xl28w7qyWGYvMVSq7hW670lHkhacH1tTKNDYwHg' };
