# Tidepool

- `src/boards.js` holds the boards and changes them. `src/filter.js` decides which boards are shown. Neither touches the page, so both can be tested in Node.js.
- `src/page.js` draws the page and saves the boards in the browser. `server.js` only serves files.
- Use plain JavaScript modules. Don't add packages.
- Run `npm test` before you finish. New behaviour needs a test in `test/`.
- Everything on the page has to work with a keyboard.
