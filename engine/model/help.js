import Base from './base.js'
import config from './config.js'

export default class Help extends Base {
    constructor(e) {
        super(e)
        this.model = 'help'
    }

    static async get(e) {
        let html = new Help(e)
        return await html.getData()
    }

    async getData() {
        let helpData = config.getConfig('help')

        const versionData = config.getConfig('version')

        const version =
            (versionData && versionData.length && versionData[0].version) || '1.0.0'

        return {
            ...this.screenData,
            saveId: 'help',
            version,
            helpData
        }
    }
}
