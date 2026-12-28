// `node -r <this> cli.js …` runs the app with the Toy language installed.
require('../../languages/index.js').loadLanguage(require('path').join(__dirname, 'languages', 'toy'));
