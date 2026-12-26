import { host } from '../../host';

export default {
    show: () => host.loading.show(),
    hide: () => host.loading.hide()
};
