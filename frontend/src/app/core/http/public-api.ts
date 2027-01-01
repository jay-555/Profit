import { environment } from '../../../environments/environment';

/** Calls made by staff screens. The guest page has no sign-in, so its calls carry no staff session, restaurant or redirects. */
export function isStaffApiUrl(url: string): boolean {
  return url.startsWith(environment.apiBaseUrl) && !url.startsWith(environment.apiBaseUrl + '/public/');
}
