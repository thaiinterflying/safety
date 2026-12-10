import { InteractionRequiredAuthError, PublicClientApplication } from '@azure/msal-browser';

// The Pages build inserts only the public origin and Entra application IDs.
const config = __TIF_PAGES_CONFIG__;
const app = new PublicClientApplication({
  auth: {
    clientId: config.clientId,
    authority: `https://login.microsoftonline.com/${config.tenantId}`,
    redirectUri: new URL('auth-callback.html', config.pagesUrl).href,
  },
  cache: { cacheLocation: 'sessionStorage' },
});
const initialized = app.initialize().then(() => true, () => false);
const scopes = [`api://${config.apiId}/${config.scope}`];
let signInAgain = false;

window.tifPagesReports = {
  endpoint: `${config.apiOrigin}/api/reports`,
  reauthenticate() { signInAgain = true; },
  async token() {
    try {
      if (!await initialized) throw new Error('MSAL initialization failed');
      const account = app.getActiveAccount();
      let result;
      if (account && !signInAgain) {
        try { result = await app.acquireTokenSilent({ account, scopes }); }
        catch (error) {
          if (!(error instanceof InteractionRequiredAuthError)) throw error;
        }
      }
      if (!result) result = await app.acquireTokenPopup({ scopes, prompt: 'select_account' });
      if (!result.accessToken || !result.account) throw new Error('Sign-in returned no API token');
      app.setActiveAccount(result.account);
      signInAgain = false;
      return result.accessToken;
    } catch {
      signInAgain = true;
      const error = new Error('TIF sign-in did not complete');
      error.name = 'PagesSignInError';
      throw error;
    }
  },
};
