import { host } from '../host';

export default {
    on: (obj: any, type: string, fn: any) => host.events.on(obj, type, fn),
    off: (obj: any, type: string, fn: any) => host.events.off(obj, type, fn),
    trigger: (obj: any, type: string, args: any[] = []) => host.events.trigger(obj, type, args)
};
