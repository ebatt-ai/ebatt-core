export {
  createDocInRegister,
  createDocVersion,
  listRegister,
  listRegisterForUser,
  getDocWithVersions,
  transitionDocStatus,
  getProjectEvents,
  computeEventHash,
  getNextDocNumber,
  getLatestEventHash,
} from './queries';
export type { CreateDocParams, CreateVersionParams } from './queries';
export * from './types';
export { appendEvent, verifyEventChainForUser } from './event-ledger';
export type { AppendEventParams, ChainVerificationResult } from './event-ledger';
export {
  computeSha256,
  stageUpload,
  finalizeUpload,
  uploadAndFinalize,
  MAX_UPLOAD_BYTES,
} from './storage';
