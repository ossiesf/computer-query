/**
 * Entry point.
 *
 * @module
 */
import "./styles.css";
import { App } from "./app";
import { DevView, readDevMode } from "./dev/devView";
import { detectDevice } from "./device";

const devView = readDevMode() ? new DevView(() => app.openDevTable()) : null;
const app = new App(devView);

app.start(detectDevice());
