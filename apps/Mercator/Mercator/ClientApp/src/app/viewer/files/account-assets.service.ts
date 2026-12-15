import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { describeRefusal, refusalCode } from '../../import/refusal';
import { FileError, type AccountAsset, type AccountAssetList } from './file-types';

/** The API of the account's own fonts and pen tables (`MercatorAssetService`). */
export const ASSETS_URL = '/api/mercator/assets';

/**
 * The account's own fonts (TrueType and OpenType, SHX) and plot style tables (CTB, STB), for the page that lists them (annotation PRD D2,
 * D15, M2, M13). What kind a file is comes from its bytes on the server; the name only labels it. A refusal reaches the caller as a
 * `FileError` whose message is the sentence in the user's language.
 */
@Injectable({ providedIn: 'root' })
export class AccountAssetsService {
  private readonly http = inject(HttpClient);
  private readonly lang = inject(SparkLanguageService);

  say(error: unknown): string {
    return describeRefusal(error, (key, fallback) => this.lang.t(key, fallback));
  }

  async list(): Promise<AccountAssetList> {
    return await this.run(() => firstValueFrom(this.http.get<AccountAssetList>(ASSETS_URL)));
  }

  /** Adds a file. The body goes as it is; the server refuses a kind it does not keep, a name the account has, and what would not fit. */
  async upload(file: Blob, name: string): Promise<AccountAsset> {
    const answer = await this.run(() =>
      firstValueFrom(
        this.http.post<{ asset: AccountAsset }>(`${ASSETS_URL}?name=${encodeURIComponent(name)}`, file, { headers: { 'Content-Type': 'application/octet-stream' } }),
      ),
    );
    return answer.asset;
  }

  async delete(id: string): Promise<void> {
    await this.run(() => firstValueFrom(this.http.delete<void>(`${ASSETS_URL}/${id}`)));
  }

  /** The file's bytes, as it was sent. */
  async bytes(id: string): Promise<Uint8Array> {
    const buffer = await this.run(() => firstValueFrom(this.http.get(`${ASSETS_URL}/${id}`, { responseType: 'arraybuffer' })));
    return new Uint8Array(buffer);
  }

  private async run<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw new FileError(this.say(error), refusalCode(error));
    }
  }
}
