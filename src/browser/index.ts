/**
 * Standalone desktop app entry point
 * Bundles R2 client for browser/Tauri WebView use without backend server
 */

import * as R2 from './r2-client';

// Expose R2 client to global scope synchronously for app-standalone.js
(window as any).R2Client = R2;
