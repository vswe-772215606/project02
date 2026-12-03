import { describe, expect, it } from 'vitest';
import { shouldAutoCancelEmptyDraft, type EmptyDraftInput } from './empty-draft';

const settled = { mutationsInFlight: 0, orderFetching: false, orderInvalidated: false };
const emptyDraft = { status: 'DRAFT', lines: [] };

const decide = (over: Partial<EmptyDraftInput>) =>
  shouldAutoCancelEmptyDraft({ order: emptyDraft, ...settled, ...over });

describe('shouldAutoCancelEmptyDraft', () => {
  it('cancels a draft that is known to be empty', () => {
    expect(decide({})).toBe(true);
  });

  it('a draft whose every line was cancelled is empty too', () => {
    expect(decide({ order: { status: 'DRAFT', lines: [{ isCanceled: true }] } })).toBe(true);
  });

  it('never cancels while the first dish is still on its way to the server', () => {
    expect(decide({ mutationsInFlight: 1 })).toBe(false);
  });

  it('never cancels after an add until the order has been read back', () => {
    // The add succeeded and invalidated the cache; the cached order still has no lines.
    expect(decide({ orderInvalidated: true, orderFetching: true })).toBe(false);
    // The refetch failed: still not known to be empty.
    expect(decide({ orderInvalidated: true })).toBe(false);
  });

  it('never cancels while the order is being refetched', () => {
    expect(decide({ orderFetching: true })).toBe(false);
  });

  it('keeps a draft that has a live line', () => {
    expect(decide({ order: { status: 'DRAFT', lines: [{ isCanceled: true }, { isCanceled: false }] } })).toBe(false);
  });

  it('touches only drafts', () => {
    expect(decide({ order: { status: 'SENT', lines: [] } })).toBe(false);
    expect(decide({ order: { status: 'CANCELED', lines: [] } })).toBe(false);
  });

  it('does nothing when no order has loaded', () => {
    expect(decide({ order: undefined })).toBe(false);
  });
});
