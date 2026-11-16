import { execFile } from 'child_process';
import path from 'path'

/**
 * 执行 TDL 进行下载
 * @param url
 * @param curPath
 * @param isOversea
 * @param proxyAddr
 * @param videoDownloadConcurrency
 * @returns {Promise<string>}
 */
export async function startTDL(url, curPath, isOversea, proxyAddr, videoDownloadConcurrency = 1) {
    return new Promise((resolve, reject) => {
        curPath = path.resolve(curPath);
        const proxy = isOversea ? [] : ["--proxy", proxyAddr];
        const concurrency = String(videoDownloadConcurrency);
        const args = ["dl", "-u", url, "-d", curPath, "-t", concurrency, "-l", concurrency, ...proxy];
        execFile("tdl", args, { timeout: 480000 }, (error, stdout, stderr) => {
            if (error) {
                reject(`[R插件][TDL]执行出错: ${ error.message }`);
                return;
            }
            if (stderr) {
                reject(`[R插件][TDL]错误信息: ${ stderr }`);
                return;
            }
            resolve(stdout);
        })
    })
}

/**
 * 保存小飞机内容到小飞机的收藏
 * @param url
 * @param isOversea
 * @param proxyAddr
 * @returns {Promise<unknown>}
 */
export async function saveTDL(url, isOversea, proxyAddr) {
    return new Promise((resolve, reject) => {
        const proxy = isOversea ? [] : ["--proxy", proxyAddr];
        const args = ["forward", "--from", url, ...proxy];
        execFile("tdl", args, { timeout: 480000 }, (error, stdout, stderr) => {
            if (error) {
                reject(`[R插件][TDL保存]执行出错: ${ error.message }`);
                return;
            }
            if (stderr) {
                reject(`[R插件][TDL保存]错误信息: ${ stderr }`);
                return;
            }
            resolve(stdout);
        })
    })
}

/**
 * 上传文件到飞机收藏夹
 * @param filePath
 * @param isOversea
 * @param proxyAddr
 * @returns {Promise<void>}
 */
export async function uploadTDL(filePath, isOversea, proxyAddr) {
    return new Promise((resolve, reject) => {
        const proxy = isOversea ? [] : ["--proxy", proxyAddr];
        const args = ["up", "-p", filePath, ...proxy];
        execFile("tdl", args, { timeout: 480000 }, (error, stdout, stderr) => {
            if (error) {
                reject(`[R插件][TDL上传]执行出错: ${ error.message }`);
                return;
            }
            if (stderr) {
                reject(`[R插件][TDL上传]错误信息: ${ stderr }`);
                return;
            }
            resolve(stdout);
        })
    })
}
