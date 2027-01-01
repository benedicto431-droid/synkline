# LaptopPlace Kenya: store and admin

## Install
Copy these files over your project (keep your own `static/images/` folder), then:

    pip install -r requirements.txt
    gunicorn app:app

Admin: `https://your-site/admin`, username `Synkline`, with the password you chose.
**Change it in Admin > Settings after your first sign-in.**

## Environment variables
| Name | Purpose |
|---|---|
| `DATA_DIR` | **Important on Render.** Folder on a persistent disk (e.g. `/var/data`) for the database and uploads |
| `SESSION_SECRET` | Keeps sign-ins and receipt codes stable. Keep your existing value |
| `ADMIN_USERNAME` | Defaults to `Synkline` |
| `ADMIN_PASSWORD` | If already set, it replaces the initial password until you change it in the panel |
| `RESET_ADMIN_PASSWORD=1` | Forgot the panel password: set, restart, sign in, then remove |
| `TUMA_EMAIL`, `TUMA_API_KEY` | M-Pesa |
| `TUMA_SANDBOX=1` | Testing only: charges at most KES 100 |
| `COHERE_API_KEY` | AI assistant and comparison |
| `PUBLIC_BASE_URL` | Your real address, used on receipts and previews |
| `BREVO_API_KEY`, `MAIL_FROM` | Sends password reset email (needed on free Render) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Alternative to Brevo on hosts that allow SMTP |
| `ADMIN_EMAIL` | Recovery email, if not set in Admin > Settings |
| `COOKIE_SECURE=0` | Only for testing on your own computer over http |

## Password reset by email
1. Create a Brevo account, verify a sender address, and create an API key.
2. Set `BREVO_API_KEY`, `MAIL_FROM` (the verified sender) and `PUBLIC_BASE_URL`.
3. In Admin > Settings, save your recovery email.
4. Sign out, click "Forgot password?" and check that the email arrives.

The link lasts 30 minutes and works once. Free Render web services block outbound SMTP, so use Brevo there.

## Google search
1. Use your own domain and set `PUBLIC_BASE_URL` to it.
2. Replace the demo products with real ones, each with a brand, real photos and a price.
3. Add the site to Google Search Console and submit `/sitemap.xml`.
4. Create a Google Business Profile for local searches.
5. Edit and add buying guides in Admin > Guides.

Ranking takes time and cannot be guaranteed.

## AdSense
1. Check the About, Contact, Privacy and warranty pages, then apply at adsense.google.com.
2. Enter your publisher ID (`ca-pub-...`) and ad slot ID in Admin > Website. `/ads.txt` is then created for you.
3. In AdSense, set up consent messages under "Privacy & messaging".
Never click your own ads.

## Orders and visitors
- Admin > Orders: each order has a Delete button, with an option to return the items to stock.
- Admin > Visitors: each visitor's pages, searches, clicks, device and source. Kept for 90 days.
- Your own visits are not counted while you are signed in as admin.
- You are collecting personal data, so keep the Privacy page accurate and check your duties under
  Kenya's Data Protection Act, including registration with the ODPC.

## Home page and search pages
- **Was price**: shows the old price crossed out. "Offers" appears on the home page once 4 or more laptops have one.
- **Badge**: shown on the laptop card. "Just arrived" appears once 4 or more laptops are marked "New".
- `/laptops` and `/laptops-under-30000`, `-50000`, `-100000` are separate pages Google can index. An empty one is hidden from Google.
- The buying advice, specs table and questions on the home page are in `templates/home_content.html` and `seo.py` (`faqs`). Read them and change anything that is not true for your shop.
- Extra guides are added once, on the first start. Edit them in the admin.

## Stylesheets
`static/css/storefront.css` is the one in use. Your original upload is kept as `static/css/storefront.original.css` and is not loaded.

## Before redeploying: keep your data
Render's free service erases local files on every redeploy, restart or sleep. Use a PostgreSQL database such as Neon:

1. In Render > your service > Environment, add `DATABASE_URL` with your Neon connection string, then redeploy.
2. Pick the same region for Render and Neon, or pages will be slow.

Products, orders, settings, reviews, photos and videos (up to 20 MB each) are then stored there, in a schema
named `store`. Keep the connection string out of your code and GitHub. Download a backup from Admin > Settings now and then.
