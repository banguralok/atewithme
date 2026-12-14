import Capacitor
import UIKit

/// The app's own screen: the same as Capacitor's, plus the plugins that live in this app instead of in a package.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(FoodPhotosPlugin())
        bridge?.registerPluginInstance(ContactsPickerPlugin())
    }
}
