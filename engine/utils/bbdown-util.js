import { execFile } from 'child_process';
import { getResolutionLabels } from "./bilibili.js";

/**
 * 根据用户选择的编码获取BBDown的编码优先级字符串
 * @param {string} videoCodec 用户选择的编码：auto, av1, hevc, avc
 * @returns {string} BBDown编码优先级字符串
 */
function getEncodingPriority(videoCodec) {
    switch (videoCodec) {
        case 'av1':
            return 'av1,hevc,avc';
        case 'hevc':
            return 'hevc,av1,avc';
        case 'avc':
            return 'avc,hevc,av1';
        default:
            // auto: 默认优先级 hevc > av1 > avc
            return 'hevc,av1,avc';
    }
}

/**
 * 使用BBDown下载
 * @param videoUrl      视频链接
 * @param downloadDir   下载目录
 * @param BBDownOptions  BBDown选项
 */
export function startBBDown(videoUrl, downloadDir, BBDownOptions) {
    const { biliSessData, biliUseAria2, biliCDN, biliResolution, videoCodec, customFilename } = BBDownOptions;

    return new Promise((resolve, reject) => {
        // 解析URL并提取参数p（页数）
        const urlObj = new URL(videoUrl);
        const params = urlObj.searchParams;
        const newParams = new URLSearchParams();
        const pageParam = params.get('p');
        // 这里提取p参数，防止丢失
        if (params.has('p')) {
            newParams.set('p', pageParam);
        }
        // 这里如果有p参数就放置到url上，没有就相当于作了一次去跟踪参数的清除
        urlObj.search = newParams.toString();
        videoUrl = urlObj.toString();

        // 判断是否是番剧
        const isBangumi = videoUrl.includes("play/ep") || videoUrl.includes("play/ss");

        const args = [videoUrl, "-e", getEncodingPriority(videoCodec), "-q",
            getResolutionLabels(biliResolution), "--work-dir", downloadDir,
            "--skip-subtitle", "--skip-cover"];
        if (isBangumi) args.push("-M", customFilename || "<videoTitle><pageNumber>话");
        else args.push("-F", customFilename || "<bvid>", "-p", pageParam || "1");
        if (biliSessData) args.push("-c", "SESSDATA=" + biliSessData);
        if (biliUseAria2) args.push("--use-aria2c");
        if (biliCDN) args.push("--upos-host", String(biliCDN));
        execFile("BBDown", args, { timeout: 480000 }, (error, stdout, stderr) => {
            if (error) {
                reject(`[R插件][BBDown]执行出错: ${error.message}`);
                return;
            }
            if (stderr) {
                reject(`[R插件][BBDown]错误信息: ${stderr}`);
                return;
            }
            resolve(stdout);
        });
    });
}


