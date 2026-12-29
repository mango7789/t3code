import { i18n } from "@pierre/diffs";
import { getLocale, getMessages, msg, onLocaleChange } from "gt-react";

import { DEFAULT_LOCALE } from "./locales";

// The editor supplies the numbers and formats them after it knows the match count.
const count = "{count}";
const index = "{index}";

export function subscribeDiffMessages() {
  let disposed = false;
  async function update() {
    const locale = getLocale();
    if (locale === DEFAULT_LOCALE) {
      // Keep the library's built-in English plural rules.
      i18n.set();
      return;
    }
    const m = await getMessages();
    if (disposed || locale !== getLocale()) return;
    i18n.set({
      locale,
      messages: {
        unmodifiedLines: m(msg`${{ count }} unchanged lines`),
        unknownUnmodifiedLines: m(msg("More unchanged lines may be available")),
        expandAll: m(msg("Expand all")),
        noNewlineAtEndOfFile: m(msg("No newline at end of file")),
        acceptCurrentChange: m(msg("Accept current change")),
        acceptIncomingChange: m(msg("Accept incoming change")),
        acceptBoth: m(msg("Accept both changes")),
        searchPlaceholder: m(msg("Find")),
        replacePlaceholder: m(msg("Replace")),
        noSearchResults: m(msg("No results")),
        searchResultCount: m(msg`${{ count }} results`),
        searchResultPosition: m(msg`${{ index }} of ${{ count }}`),
        matchCase: m(msg("Match case")),
        wholeWord: m(msg("Match whole word")),
        regularExpression: m(msg("Use regular expression")),
        replaceMatch: m(msg("Replace")),
        replaceAllMatches: m(msg("Replace all")),
        previousMatch: m(msg("Previous match")),
        nextMatch: m(msg("Next match")),
        closeSearch: m(msg("Close")),
        toggleReplace: m(msg("Toggle replace")),
      },
    });
  }
  void update();
  const unsubscribe = onLocaleChange(() => void update());
  return () => {
    disposed = true;
    unsubscribe();
  };
}
