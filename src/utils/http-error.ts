class HttpError extends Error {
    code: number
    constructor(message: string, errorCode: number) {
        super(message)
        this.code = errorCode
        Object.setPrototypeOf(this, HttpError.prototype)
    }
}

export default HttpError

// utils/http-error.ts
// export default class HttpError extends Error {
//     constructor(message: string, public statusCode = 500) {
//         super(message)
//         this.name = 'HttpError'
//     }
// }

