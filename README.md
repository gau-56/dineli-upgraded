# Cafe QR ordering

Customers scan a table QR code, customise their order, and it appears on the kitchen screen.

## Run (Windows PowerShell)

    python -m venv venv
    .\venv\Scripts\Activate.ps1
    pip install -r requirements.txt
    $env:STAFF_PIN = "4821"            # change the default 1234
    $env:CAFE_NAME = "Your Cafe Name"
    python app.py

The terminal prints the addresses. Open them from a phone on the same Wi-Fi.

- Customers:  http://<your-pc-ip>:5000/menu?table=1
- Kitchen:    http://<your-pc-ip>:5000/kitchen   (PIN login)
- Admin + printable QR codes: http://<your-pc-ip>:5000/admin

If the QR codes show the wrong address, set it yourself before starting:

    $env:BASE_URL = "http://192.168.1.20:5000"

If phones cannot connect, allow Python through Windows Firewall (private networks).

## Other settings
TABLE_COUNT (default 10), SECRET_KEY (set a long random value before going live).

## Edit the menu
Items and options are seeded from the SEED list in app.py on first run.
To start over with a new menu, stop the app, delete cafe.db, edit SEED, run again.

## Photos (optional)
Put a photo in static/img named after the item, e.g. masala-chai.jpg, brownie.png, cold-coffee.webp.
The admin page lists the exact file name for every item. Items without a photo show an icon tile.
Square photos around 400x400 px look best.
