import {
  createOptionsResponse,
  handleWebDAVProxyRequest,
} from '../../src/services/webdav-proxy-core';

export const onRequestOptions: PagesFunction = async (context) => {
  return createOptionsResponse(context.request as unknown as Request);
};

export const onRequestPost: PagesFunction = async (context) => {
  return handleWebDAVProxyRequest(context.request as unknown as Request);
};
