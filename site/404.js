// GitHub Pages has no file for addresses inside the demo, so send those to the demo to open.
const demo = document.currentScript.src.replace(/404\.js$/, 'demo');
if (window.location.href.startsWith(`${demo}/`)) window.location.replace(`${demo}/?to=${encodeURIComponent(window.location.href.slice(demo.length))}`);
