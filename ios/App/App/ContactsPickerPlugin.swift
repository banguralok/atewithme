import Capacitor
import Contacts
import ContactsUI
import UIKit

/// "Share with" and "Who was with you": lets the person pick a contact from their own address book instead of typing a number or an
/// email address (js/contacts.js is the page's side of this).
///
/// How it keeps the address book private: this uses iOS's own contact picker (CNContactPickerViewController). It runs outside the app,
/// so the app is never given the address book and iOS asks for no permission (there is no NSContactsUsageDescription, and a test checks
/// that none is added). The app receives ONLY the contact or contacts the person taps: the name, the first phone number and the first
/// email address. Nothing is read in the background, nothing is saved by this code, and nothing is uploaded: the values fill in the
/// field on the page, and go anywhere only when the person sends the invitation themselves.
@objc(ContactsPickerPlugin)
public class ContactsPickerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ContactsPickerPlugin"
    public let jsName = "ContactsPicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
    ]

    // The picker's delegate is only weakly held by the picker, so it is kept here until the picker is done.
    private var active: PickerDelegate?

    @objc func pick(_ call: CAPPluginCall) {
        let multiple = call.getBool("multiple") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let host = self.bridge?.viewController else {
                call.reject("unavailable")
                return
            }
            if self.active != nil {   // one picker at a time
                call.resolve(["contacts": []])
                return
            }
            let picker = CNContactPickerViewController()
            let delegate = PickerDelegate(multiple: multiple) { [weak self] contacts in
                self?.active = nil
                call.resolve(["contacts": contacts])
            }
            self.active = delegate
            picker.delegate = delegate
            host.present(picker, animated: true)
        }
    }
}

/// Answers for one picker: the people tapped, or none when it is cancelled. Single and multiple choice are different delegate methods,
/// and implementing the "several" one is what makes the picker allow several, so each mode answers through its own method.
private final class PickerDelegate: NSObject, CNContactPickerDelegate {
    private let multiple: Bool
    private let done: ([JSObject]) -> Void
    private var finished = false

    init(multiple: Bool, done: @escaping ([JSObject]) -> Void) {
        self.multiple = multiple
        self.done = done
    }

    private func finish(_ contacts: [CNContact]) {
        guard !finished else { return }
        finished = true
        done(contacts.map(Self.describe))
    }

    func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
        if !multiple { finish([contact]) }
    }

    func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
        if multiple { finish(contacts) }
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        finish([])
    }

    private static func describe(_ contact: CNContact) -> JSObject {
        var out: JSObject = [:]
        out["name"] = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
        out["tel"] = contact.phoneNumbers.first?.value.stringValue ?? ""
        out["email"] = (contact.emailAddresses.first?.value as String?) ?? ""
        return out
    }
}
