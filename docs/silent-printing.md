# Silent receipt printing at the counter

Bills and receipts print from a hidden frame on the page, so no pop-up window opens and pop-up blockers never stop a receipt.
By default Chrome still shows its print dialog. To print straight to the counter printer with no dialog:

1. Set the receipt printer as the default printer in Windows (Settings → Bluetooth & devices → Printers & scanners), and turn off
   "Let Windows manage my default printer".
2. Make a shortcut for the counter: right-click Chrome → Properties, and add ` --kiosk-printing` at the end of **Target**, after the
   closing quote. For example: `"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing`
3. Close every Chrome window, open Chrome from that shortcut and sign in to HospitalityOS.

Print bill and Settle now print at once on the default printer. Use this shortcut only on the billing counter: every print in that
Chrome goes straight to the printer.
