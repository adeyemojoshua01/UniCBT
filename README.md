```text name=README.md
# AcademyCBT (UniCBT)

AcademyCBT is a web-based Computer-Based Testing and study platform for practicing course questions, viewing study notes, tracking performance, and saving progress.

Live website: https://academycby.vercel.app

## Features

- Course and subject question banks
- Timed CBT-style examinations
- Study notes with search and table of contents
- Mathematical and chemical equation rendering
- Reference image viewing and downloads
- Bookmarks and text highlights
- Firebase authentication and cloud synchronization
- AI-assisted explanations and question tools
- YouTube playlist integration
- Progressive Web App support
- Light and dark themes
- Admin quota monitoring panel

## Technology Stack

- HTML5
- CSS3
- Vanilla JavaScript
- Tailwind CSS browser build
- Firebase Authentication and Firestore
- MathJax
- Marked.js
- Tesseract.js
- Vercel serverless functions
- Web App Manifest and service worker

## Project Structure

```text
.
├── admin-quota-panel/     # AI quota monitoring interface
├── api/                   # Vercel serverless functions
├── css/                   # Application and theme stylesheets
├── js/                    # Core application modules
├── question-banks/        # Course questions, notes, and loader
├── index.html             # Main application page
├── insights.html          # Usage insights page
├── notes-builder.html     # Study-note creation interface
├── question-builder.html  # Question-bank creation interface
├── manifest.webmanifest   # PWA metadata
├── sw.js                  # Service worker
├── icon.svg               # Application icon
└── vercel.json            # Vercel configuration
```

## Running Locally

### Static HTTP server

```bash
cd UniCBT
python -m http.server 8080
```

Open:

```text
http://localhost:8080
```

Alternatively, open the project in VS Code and use the Live Server extension.

## Important Files

- `index.html` — main UI, application containers, scripts, and question-bank loading
- `js/app-core.js` — core application state and UI
- `js/app-exam.js` — exam flow and question navigation
- `js/app-ai.js` — AI assistance features
- `js/app-results.js` — scoring and results
- `js/auth.js` — authentication behavior
- `js/firebase-config.js` — Firebase configuration
- `js/sync.js` — synchronized study data
- `js/navigation.js` — navigation behavior
- `js/math-formatter.js` — mathematical text formatting
- `js/image-viewer.js` — reference images
- `js/explanation-viewer.js` — explanation display
- `sw.js` — offline and cache support
- `manifest.webmanifest` — PWA metadata
- `vercel.json` — deployment settings

## Serverless API Functions

- `api/ai-brain.js` — AI assistance backend
- `api/admin-stats.js` — administrative usage statistics
- `api/admin-quota.js` — provider quota reporting
- `api/publish-bank.js` — question-bank publishing
- `api/youtube-playlist.js` — YouTube playlist integration

## Firebase Configuration

Firebase Authentication and Firestore are configured through `js/firebase-config.js`.

Before deploying a new copy:

1. Create a Firebase project.
2. Enable the required authentication providers.
3. Create and configure a Firestore database.
4. Replace the configuration values with your project values.
5. Add authorized domains in Firebase Authentication.
6. Configure Firestore Security Rules to restrict access.

Do not expose private service credentials in client-side JavaScript.

## Environment Variables

Serverless functions may require credentials for external AI or API providers.

Configure these values in Vercel's environment settings or in your local serverless environment. Never commit API keys, passwords, service-account files, or private environment files.

## Vercel Deployment

1. Import the repository into Vercel.
2. Use the static or `Other` framework preset.
3. Configure required environment variables.
4. Deploy the `main` branch.

`vercel.json` also:

- Configures serverless function execution durations
- Prevents indexing and caching of `insights.html`
- Proxies Firebase authentication routes to Firebase Hosting

## PWA Support

The app uses:

- `manifest.webmanifest`
- `icon.svg`
- `sw.js`

PWA installation and offline behavior vary by browser and deployment environment.

## Security Notes

- Firebase configuration in browser code is not a secret.
- Firestore Security Rules must restrict each user's data.
- Provider credentials belong in server-side environment variables.
- Validate authorization in every API endpoint.
- Do not place administrator passwords or quota credentials in client JavaScript.

## Contributing

1. Fork the repository.
2. Create a feature branch.
3. Keep HTML, CSS, JavaScript, question banks, and API logic in their existing directories.
4. Test desktop and mobile layouts locally.
5. Open a pull request describing your changes.

## Links

- Repository: https://github.com/adeyemojoshua01/UniCBT
- Live website: https://academycby.vercel.app
```
