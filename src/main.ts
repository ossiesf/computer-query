/**
 * Entry point.
 *
 * @module
 */
import "./styles.css";
import { App } from "./app";
import { DevView, readDevMode } from "./dev/devView";
import { detectDevice } from "./device";

// Tells the page's early browser check (index.html) that the app's code loaded, so a later error isn't mistaken for an unsupported browser.
window.cqStarted = true;

const devView = readDevMode() ? new DevView(() => app.openDevTable()) : null;
const app = new App(devView);

app.start(detectDevice());
