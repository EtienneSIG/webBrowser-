import { isWebUrl } from './navigation.js';

export async function openInExternalBrowser(
  url: string,
  confirm: (domain: string) => Promise<boolean>,
  open: (address: string) => Promise<void>,
): Promise<boolean> {
  if (!isWebUrl(url)) throw new Error('Cette page ne peut pas être ouverte dans un autre navigateur.');
  if (!await confirm(new URL(url).hostname.slice(0, 180))) return false;
  await open(url);
  return true;
}
