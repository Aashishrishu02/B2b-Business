import axios from 'axios';
import type { ApiErrorResponse } from '../types/api';

export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly code?: string;
  readonly messages: string[];
  readonly isUnauthorized: boolean;
  readonly isForbidden: boolean;
  readonly isServiceUnavailable: boolean;
  readonly isNetworkError: boolean;

  constructor(params: {
    message: string;
    code?: string;
    messages?: string[];
    statusCode: number;
    isNetworkError?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.messages = params.messages ?? [params.message];
    this.isUnauthorized = params.statusCode === 401;
    this.isForbidden = params.statusCode === 403;
    this.isServiceUnavailable = params.statusCode === 503;
    this.isNetworkError = Boolean(params.isNetworkError);
  }
}

export function extractApiError(error: unknown): ApiClientError {
  if (error instanceof ApiClientError) {
    return error;
  }

  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return new ApiClientError({
        message:
          'Unable to reach the backend server. Please verify the API service is running.',
        statusCode: 0,
        isNetworkError: true,
      });
    }

    const status = error.response.status;
    const data = error.response.data as Partial<ApiErrorResponse> | undefined;

    if (data && data.message !== undefined) {
      const messages = Array.isArray(data.message)
        ? data.message
        : [String(data.message)];
      return new ApiClientError({
        message: messages.join('. '),
        code: typeof data.code === 'string' ? data.code : undefined,
        messages,
        statusCode: status,
      });
    }

    return new ApiClientError({
      message: error.message || `Request failed with status ${status}`,
      statusCode: status,
    });
  }

  if (error instanceof Error) {
    return new ApiClientError({
      message: error.message,
      statusCode: 500,
    });
  }

  return new ApiClientError({
    message: 'An unexpected error occurred',
    statusCode: 500,
  });
}
