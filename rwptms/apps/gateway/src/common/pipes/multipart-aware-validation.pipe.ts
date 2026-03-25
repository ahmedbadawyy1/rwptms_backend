import {
  ValidationPipe,
  ArgumentMetadata,
  Injectable,
  Optional,
  Inject,
  Scope,
} from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { Request } from 'express';

/**
 * Global ValidationPipe that does not reject unknown fields (e.g. "file")
 * when the request is multipart/form-data, so file uploads work with
 * forbidNonWhitelisted: true on other routes.
 */
@Injectable({ scope: Scope.REQUEST })
export class MultipartAwareValidationPipe extends ValidationPipe {
  constructor(
    @Optional()
    @Inject(REQUEST)
    private readonly request?: Request & {
      _skipStrictBodyValidation?: boolean;
    },
  ) {
    super({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    });
  }

  override async transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<unknown> {
    const skipStrict = this.request?._skipStrictBodyValidation === true;
    if (skipStrict) {
      const originalForbid = this.validatorOptions.forbidNonWhitelisted;
      this.validatorOptions.forbidNonWhitelisted = false;
      try {
        return await super.transform(value, metadata);
      } finally {
        this.validatorOptions.forbidNonWhitelisted = originalForbid;
      }
    }
    return super.transform(value, metadata);
  }
}
