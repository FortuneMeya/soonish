# soonish
soonish

Soonish

A small group-planning app. A signed-in organizer creates a plan and invite link; anyone in the workspace with that link can vote without a separate Soonish account. Plans and votes are stored in the Site's D1 database.

Build with `npm run build` and validate the Worker artifact with `npm run validate`.

The Site uses Sign in with ChatGPT identity headers for organizers. Anonymous voters use an HTTP-only browser cookie. D1 is declared as `DB` in `.openai/hosting.json`.

Soonish Plus checkout is guarded by two hosted environment variables: `SOONISH_CHECKOUT_URL` and `SOONISH_PLUS_READY=true`. Keep the second value unset until checkout and paid-feature fulfillment are fully wired. The button does not charge anyone while the feature is being set up.
