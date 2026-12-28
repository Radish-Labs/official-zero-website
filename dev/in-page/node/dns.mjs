export const lookup = (host, options, done) => (done ?? options)(new Error('There is no internet inside this page'))
