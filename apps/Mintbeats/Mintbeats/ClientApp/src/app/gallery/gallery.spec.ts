import { cardOf, galleryRequest, licenceName, licenceUrl, PAGE_SIZE } from './gallery';

describe('galleryRequest', () => {
  it('asks for the newest first, and for nothing that was not chosen', () => {
    expect(galleryRequest('  ', '', 'newest', 0)).toEqual({
      search: undefined, sortColumns: [{ property: 'PublishedAt', direction: 'descending' }], columns: [], skip: 0, take: PAGE_SIZE,
    });
  });

  it('puts the most liked first, and the newer of two that are liked as much', () => {
    const request = galleryRequest(' canon ', 'Folk', 'liked', 24);
    expect(request.search).toBe('canon');
    expect(request.columns).toEqual([{ name: 'Genre', includes: ['Folk'] }]);
    expect(request.sortColumns.map((s) => s.property)).toEqual(['Likes', 'PublishedAt']);
  });
});

describe('cardOf', () => {
  it('reads a row of the query', () => {
    const card = cardOf({
      id: 'publications/abc',
      values: [{ key: 'Title', value: 'Scale' }, { key: 'Composer', value: '' }, { key: 'AuthorName', value: 'Ann' }, { key: 'Likes', value: 3 }],
    });
    expect(card).toEqual({ key: 'abc', title: 'Scale', composer: null, author: 'Ann', likes: 3, removed: false });
  });
});

describe('licences', () => {
  it('leads to the text of a Creative Commons licence, and nowhere for another', () => {
    expect(licenceUrl('CcBySa')).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
    expect(licenceName('Cc0')).toBe('CC0');
    expect(licenceUrl('AllRightsReserved')).toBeNull();
    expect(licenceName('constructor')).toBeNull();
  });
});
