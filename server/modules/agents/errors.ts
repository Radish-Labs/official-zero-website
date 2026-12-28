/** A refusal in the words of OAuth. The code is for the app, the sentence for whoever reads its log or our error page. */
export class OAuthError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'OAuthError'
    this.code = code
  }
}
