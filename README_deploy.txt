Deploy instructions (GitHub Pages / Netlify / Vercel)

1) Create a new public GitHub repository, upload all files and the "icons" folder.
2) In GitHub repo settings -> Pages -> select branch main / root -> Save. After a minute your site is available at https://<your-username>.github.io/<repo>/
3) Or drag & drop this folder to Netlify/Vercel (they will provide an HTTPS URL).
4) On iOS:
   - Open the HTTPS URL in Safari.
   - Tap "Allow" when location permission is requested (Startボタンを押す→位置情報を許可).
   - If prompted, tap the "加速度センサー許可" button to enable DeviceMotion (required on iOS 13+).
   - Optionally "Add to Home Screen" to use the app in standalone mode (PWA).

Notes:
- Must be served over HTTPS for geolocation and sensors to work.
- For accurate routing/navigation, integrate a routing API (OpenRouteService, OSRM, or Google Directions).
