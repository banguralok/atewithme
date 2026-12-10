// The public half of the key pair that lets this site send push notifications to browsers (supabase/PUSH_SETUP.md). It is meant to be
// public: the private half lives only as a secret on the send-push function. Empty until the keys are made; while it is empty, browsers
// are not offered notifications (the apps do not need it).
const AteWithMePushConfig = { vapidPublicKey: '' };
