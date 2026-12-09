import * as path from 'path';

/**
 * Path of the Admin Portal (admin-qa.jp-preprod.ngcom.amway.net) login state (storageState) file.
 *
 * The Admin Portal uses Azure AD SSO and the account has Microsoft Authenticator number-matching MFA,
 * which a script cannot complete. So tests/admin.setup.ts logs in once in a headed browser
 * (MFA approved manually on the phone) and writes the session here for the chromium-admin project.
 * The file contains session credentials; playwright/.auth/ is excluded in .gitignore.
 */
export const ADMIN_AUTH_FILE = path.join(__dirname, '..', 'playwright', '.auth', 'admin.json');
