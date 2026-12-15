import { describe, expect, it } from 'vitest';
import { SAME_PROBLEM, SUGGEST_MERGE, bugSimilarity, problemWords, similarBugs, similarGroups } from './bug-similarity';

const t = (title: string, module?: string) => ({ title, ...(module ? { module } : {}) });

describe('bug similarity', () => {
  it('sees one problem in titles that differ only in where it is', () => {
    for (const [a, b] of [
      ['Add Produce – Web – Dev – Placeholder text is cropped in the Quality Grade field', 'Edit Profile – Web – Dev – Placeholder of the Country field is cut off'],
      ['Login – Web – Dev – Placeholder "Enter your registered email address" is cropped', 'Sign Up – Web – Dev – Placeholder "Sel…" is truncated'],
      ['Orders – Mobile – UAT – Save button overlaps the bottom navigation', 'Profile – Mobile – UAT – Save button is overlapped by the bottom navigation'],
      ['Leads – Web – Dev – Large empty space below the table', 'Reports – Web – Dev – Too much white space below the table'],
      ['Users – Web – Dev – Email field accepts an invalid email', 'Vendors – Web – Dev – Email field allows invalid email addresses'],
      ['Clients – Web – Dev – Error message is not shown for an empty required field', 'Teams – Web – Dev – Validation message missing for empty required fields'],
    ] as const) {
      expect(bugSimilarity(t(a), t(b)), `${a} / ${b}`).toBeGreaterThanOrEqual(SAME_PROBLEM);
    }
  });

  it('keeps different problems apart, even on the same part of the screen', () => {
    for (const [a, b] of [
      ['Cart – Mobile – Dev – Save button is cropped', 'Cart – Mobile – Dev – Save button does not respond'],
      ['Login – Web – Dev – Password field accepts spaces only', 'Login – Web – Dev – Password field placeholder is cropped'],
      ['Cart – Mobile – Dev – Total ignores the discount code', 'Cart – Mobile – Dev – Discount code can be used twice'],
      ['Users – Web – Dev – User list is not sorted by name', 'Users – Web – Dev – User list export is empty'],
      ['Home – Web – Dev – Banner image is stretched', 'Home – Web – Dev – Banner link opens the wrong page'],
      ['Reports – Web – Dev – Export ignores the date filter', 'Reports – Web – Dev – Date filter resets after reload'],
    ] as const) {
      expect(bugSimilarity(t(a), t(b)), `${a} / ${b}`).toBeLessThan(SAME_PROBLEM);
    }
  });

  it('ignores the module, the platform and quoted text', () => {
    expect([...problemWords(t('Add Produce – Web – Dev – Add Produce placeholder "Sel…" is clipped', 'Add Produce'))].sort())
      .toEqual([...problemWords(t('[Orders] Placeholder is cut off in Orders', 'Orders'))].sort());
    // A module name that is also part of the problem is kept.
    expect(problemWords(t('Search – Web – Dev – Search field is cropped', 'Search')).has('search')).toBe(true);
    // An apostrophe is not a quotation mark.
    expect(problemWords(t("The user's address isn't saved")).has('address')).toBe(true);
  });

  it('asks about every cut-off text, wherever it is, but a crop in a field is not cut-off text', () => {
    const cut = [
      'Profile – Mobile – Dev – Home Address on Profile is cut off with "…" and hides Apt, City, State and ZIP when Street is long',
      'Invite User – Mobile – Dev – Name error message is truncated so the allowed characters can not be read',
      'Transactions – Web – Dev – Close date is clipped in the list at 1280 px',
      'Add Task – Mobile – Dev – Transaction field cuts the deal address',
    ];
    for (const a of cut) for (const b of cut) expect(bugSimilarity(t(a), t(b)), `${a} / ${b}`).toBeGreaterThanOrEqual(SUGGEST_MERGE);
    expect(bugSimilarity(t('Farm – Mobile – Dev – Crop saves the quantity without a unit'), t(cut[2]!))).toBeLessThan(SAME_PROBLEM);
    expect(problemWords(t('Rows – Web – Dev – Times are not aligned')).has('misalign')).toBe(true);
    expect(problemWords(t('Rows – Web – Dev – Total is not shown')).has('miss')).toBe(true);
  });

  it('gives the same score whichever bug comes first, and 1 for the same title', () => {
    const a = t('Leads – Web – Dev – Column header is misaligned with its values');
    const b = t('Leads – Web – Dev – Column values do not line up, header misaligned');
    expect(bugSimilarity(a, b)).toBe(bugSimilarity(b, a));
    expect(bugSimilarity(a, a)).toBe(1);
    expect(bugSimilarity(t('…'), t('…'))).toBe(0);
  });

  it('lists the most alike first', () => {
    const bugs = [
      { id: '1', title: 'Cart – Web – Dev – Pay button does not respond' },
      { id: '2', title: 'Profile – Web – Dev – Placeholder is cropped in the State field' },
      { id: '3', title: 'Orders – Web – Dev – Placeholder is cropped' },
    ];
    expect(similarBugs(t('Vendors – Web – Dev – Placeholder is clipped'), bugs).map((x) => x.bug.id)).toEqual(['3', '2']);
  });

  it('groups saved bugs that are one problem, largest group first', () => {
    const bugs = [
      'Add Produce – Web – Dev – Placeholder text is cropped', 'Cart – Web – Dev – Total ignores the discount code', 'Profile – Web – Dev – Placeholder is cut off',
      'Leads – Web – Dev – Too much white space below the table', 'Orders – Web – Dev – Placeholder is truncated', 'Teams – Web – Dev – Large empty area below the table',
    ].map((title, i) => ({ id: String(i), title }));
    expect(similarGroups(bugs, SUGGEST_MERGE).map((g) => g.map((b) => b.id))).toEqual([['0', '2', '4'], ['3', '5']]);
    expect(similarGroups([bugs[1]!])).toEqual([]);
  });
});
