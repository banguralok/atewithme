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

    // The picker only holds its delegate weakly, so it is kept here until the picker is done.
    private var active: PickerDelegateBase?

    @objc func pick(_ call: CAPPluginCall) {
        let multiple = call.getBool("multiple") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let host = self.bridge?.viewController else {
                call.reject("unavailable")
                return
            }
            if let old = self.active {
                if host.presentedViewController is CNContactPickerViewController {   // one picker at a time
                    call.resolve(["contacts": []])
                    return
                }
                old.abandon()   // its picker is gone without having said so: answer its call (empty) and carry on
            }
            let done: ([JSObject]) -> Void = { [weak self] contacts in
                self?.active = nil
                call.resolve(["contacts": contacts])
            }
            let delegate: PickerDelegateBase = multiple ? MultiPickerDelegate(done: done) : SinglePickerDelegate(done: done)
            self.active = delegate
            let picker = CNContactPickerViewController()
            picker.delegate = delegate as? CNContactPickerDelegate
            host.present(picker, animated: true)
        }
    }
}

/// Answers for one picker: the people tapped, or none when it is cancelled.
///
/// iOS decides single or several choice by WHICH delegate method exists: a delegate that has the "several" method puts the picker in
/// multiple-choice mode and the "one" method is then never called. So the two modes are two separate classes, each with only its own
/// method; one class with both would never answer a single choice (the "Share with" path).
private class PickerDelegateBase: NSObject {
    private let done: ([JSObject]) -> Void
    private var finished = false

    init(done: @escaping ([JSObject]) -> Void) {
        self.done = done
    }

    fileprivate func finish(_ contacts: [CNContact]) {
        guard !finished else { return }
        finished = true
        done(contacts.map(PickerDelegateBase.describe))
    }

    fileprivate func abandon() { finish([]) }

    private static func describe(_ contact: CNContact) -> JSObject {
        var out: JSObject = [:]
        out["name"] = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
        out["tel"] = contact.phoneNumbers.first?.value.stringValue ?? ""
        out["email"] = (contact.emailAddresses.first?.value as String?) ?? ""
        return out
    }
}

private final class SinglePickerDelegate: PickerDelegateBase, CNContactPickerDelegate {
    func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
        finish([contact])
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        finish([])
    }
}

private final class MultiPickerDelegate: PickerDelegateBase, CNContactPickerDelegate {
    func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
        finish(contacts)
    }

    func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        finish([])
    }
}
