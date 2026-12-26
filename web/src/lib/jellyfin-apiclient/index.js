import { host } from '../../host';

export const ServerConnections = {
    getApi: serverId => host.ServerConnections.getApiClient(serverId)
};
