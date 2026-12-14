/**
 * Fork (snotra): the request variable the frame-session resolver sets, declared here so
 * the upstream context type in `http/types.ts` stays untouched.
 */
declare module "../http/types.js" {
  interface AppVariables {
    /** Set by the frame-session resolver when a valid partitioned frame session
     *  identified the person. The page policy then widens `frame-ancestors`. */
    embedFrame?: true;
  }
}

export {};
