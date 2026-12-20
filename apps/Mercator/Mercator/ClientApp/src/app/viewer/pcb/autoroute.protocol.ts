import type { AutoInput, AutoResult, AutorouteNews } from '@mintplayer/mercator-pcb';

/** What the page asks of a worker that routes: a board, once, and then at most to stop with the best it has. */
export type AutorouteRequest = { readonly kind: 'start'; readonly input: AutoInput } | { readonly kind: 'stop' };

export type AutorouteResponse = { readonly kind: 'news'; readonly news: AutorouteNews } | { readonly kind: 'result'; readonly result: AutoResult } | { readonly kind: 'failed'; readonly error: string };
