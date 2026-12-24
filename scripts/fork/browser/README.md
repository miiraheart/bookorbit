# Browser checks on a release copy

Screenshots and checks of the web app in a real browser, run on the server against a release copy (a container named `<name>-app`, such as `rel8-app`), never against the live app.

## Files

- `lib-browser.js`: the shared helpers (launch at phone or desktop size, sign in, go to a page, shots, console and HTTP errors per step, language and light or dark through the app's own settings). It refuses to load unless `BASE_URL` is a copy.
- `copy-target.js`: the rule for what counts as a copy; `copy-guard.sh`: the same rule on the server, plus the container's networks and health. Every run script sources it.
- `shot-spec.js` (the page list), `navigation.js` (did a page open), `shot-run.js` (the run, without a browser of its own), `shoot.js`, `run-shots.sh`: the screenshot runner.
- `pages/<list>.json`: one page list per screen-queue row: the pages and states to shoot (format in `shot-spec.js`).

## Taking screenshots

On the server, from a checkout of this branch (for example `git archive <branch> scripts/fork/browser | tar -x -C <folder>`):

```
bash scripts/fork/browser/run-shots.sh rel8-app pr131-file-problems pr131-shots
```

Every page of the list is shot at 390 and 1440 px, light and dark, English and French, into `smoke/ui-shots/<run>` as `<page>-<width>-<mode>-<language>.png`, with `shots.json` (for each shot: did the page load, which step failed, what the page logged; and what went wrong outside a single shot) and `run.log`. The copy's test account changes language and colour scheme during the run and gets both back after each width; the run fails when they could not be put back.

A shot whose step fails is still taken and counted as a failure, so a page list written for a change that is not in the copy says so instead of passing. For that, wait for the new thing itself (`waitFor`), not for the page around it, and name what must not be there (`absent`).

## Tests

```
node --test scripts/fork/browser/*.test.js
```

The gate runs them as "browser check cases".
