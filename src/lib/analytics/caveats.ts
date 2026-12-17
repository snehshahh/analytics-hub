/** The honest small print that goes with every Search Console and PostHog number, in the UI and in MCP tool output. */

export const GSC_CAVEATS = {
  data_lag:
    "Search Console data lags 2-3 days. Reports end at the newest day Google has published final data for.",
  anonymized_queries:
    "Google hides rare (anonymized) queries for privacy. They are absent from query rows, so query totals undercount real traffic.",
  totals_vs_lists:
    "Totals are the property totals from Search Console (they include anonymized queries). Query and page lists leave those out, so they won't add up to the totals.",
} as const;

export const GSC_CAVEAT_LIST = Object.values(GSC_CAVEATS);

export const POSTHOG_CAVEATS = {
  window: "PostHog numbers cover whole UTC days ending yesterday.",
  users: "Users are distinct PostHog persons: one person on two devices without identify() counts twice.",
} as const;

export const POSTHOG_CAVEAT_LIST = Object.values(POSTHOG_CAVEATS);
