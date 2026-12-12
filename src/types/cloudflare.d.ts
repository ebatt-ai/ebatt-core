/**
 * CloudFlare Workers environment bindings
 */
interface CloudFlareEnv {
  // Browser Rendering API binding
  BROWSER: any;

  // Asset binding (existing)
  ASSETS?: any;
}

// Global environment for CloudFlare Workers
declare global {
  namespace CloudflareEnv {
    interface Env extends CloudFlareEnv {}
  }
}

export {};
