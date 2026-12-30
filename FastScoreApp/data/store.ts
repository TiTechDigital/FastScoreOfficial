// Where to rate the app, once a store lists it.
//
// Asked of the store itself rather than assumed: before the app is published
// there is no page to send anybody to, and a "Rate" row that opens "not found"
// is worse than none. Settings draws the row only when this answers.

import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Application from 'expo-application';

let asked: Promise<string> | null = null;

async function find(): Promise<string> {
  // Expo Go would answer with its own listing.
  if (Platform.OS === 'web' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return '';
  const id = Application.applicationId;
  if (!id) return '';
  if (Platform.OS === 'android') {
    const page = `https://play.google.com/store/apps/details?id=${id}`;
    const res = await fetch(page);
    return res.ok ? page : '';
  }
  const d = await fetch(`https://itunes.apple.com/lookup?bundleId=${id}`).then((r) => r.json());
  const url = String(d?.results?.[0]?.trackViewUrl || '');
  return url ? `${url.split('?')[0]}?action=write-review` : '';
}

/** The store page to rate the app on, or '' while there is none. */
export const reviewUrl = (): Promise<string> => (asked ??= find().catch(() => { asked = null; return ''; }));
