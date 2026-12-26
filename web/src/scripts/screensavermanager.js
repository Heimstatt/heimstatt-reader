import { host } from '../host';

// The screensaver manager is not available to plugins. Reporting activity keeps the idle time low instead.
const INTERVAL = 4000;
let timer = null;

export default {
    block() {
        clearInterval(timer);
        host.inputManager.notify();
        timer = setInterval(() => host.inputManager.notify(), INTERVAL);
    },
    unblock() {
        clearInterval(timer);
        timer = null;
    }
};
