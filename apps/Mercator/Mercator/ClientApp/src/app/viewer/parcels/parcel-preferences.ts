// What the cadastral file's header remembers of the user (docs/mercator_surveying_PRD.md D24): the author and the surveyor's federal
// number, which are the same on every plan. They stay in this browser's local storage, as the drafting aids do, and are never sent
// anywhere. The plan's date and the lot number are of one plan, so they are not kept.

const STORAGE_KEY = 'mercator.parcels.header';

export interface ParcelPreferences {
  readonly author: string;
  readonly surveyorId: string;
}

export function loadParcelPreferences(): ParcelPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<ParcelPreferences> | null;
    if (stored === null || typeof stored !== 'object') return { author: '', surveyorId: '' };
    return { author: typeof stored.author === 'string' ? stored.author : '', surveyorId: typeof stored.surveyorId === 'string' ? stored.surveyorId : '' };
  } catch {
    return { author: '', surveyorId: '' };
  }
}

export function saveParcelPreferences(preferences: ParcelPreferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage is full or off: the header is filled in again next time.
  }
}
