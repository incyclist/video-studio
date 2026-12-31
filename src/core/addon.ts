/**
 * The models that find faces. They are not part of the app: users who want them load them once, from the pages of their makers.
 * The addresses belong to a fixed state, and the content is checked.
 */
export interface AddonFile { name: string, url: string, size: number, sha256: string }

/** Change it with the files: finds of an earlier version stay, but can be searched again */
export const ADDON_VERSION = '1'
export const ADDON_FILES: AddonFile[] = [
    // YuNet, MIT
    {
        name: 'faces.onnx', size: 229_738, sha256: 'ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0',
        url: 'https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/face_detection_yunet_2026may.onnx'
    },
    // YOLOX-Tiny, Apache 2.0
    {
        name: 'people.onnx', size: 20_219_662, sha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7',
        url: 'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx'
    }
]

export type AddonProblem = 'offline' | 'server' | 'space' | 'damaged' | 'start'
export type AddonState =
    /** there is nothing for this computer */
    | { state: 'unavailable' }
    /** `size`: bytes to download */
    | { state: 'off', size: number }
    /** `rate`: seconds of computing for each second of a recording */
    | { state: 'on', version: string, rate: number }
