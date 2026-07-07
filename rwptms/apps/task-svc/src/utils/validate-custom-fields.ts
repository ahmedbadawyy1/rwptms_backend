import { RpcException } from '@nestjs/microservices';

type FieldDef = {
  fieldKey: string;
  label: string;
  type: string;
  options?: unknown[];
  required?: boolean;
};

export function validateCustomFields(
  definitions: FieldDef[],
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const input = values ?? {};
  const result: Record<string, unknown> = {};

  for (const def of definitions) {
    const val = input[def.fieldKey];
    if (val === undefined || val === null || val === '') {
      if (def.required) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: `Custom field "${def.label}" is required`,
        });
      }
      continue;
    }
    switch (def.type) {
      case 'text':
      case 'url':
        if (typeof val !== 'string') {
          throw fieldTypeError(def.label);
        }
        result[def.fieldKey] = val;
        break;
      case 'number':
        if (typeof val !== 'number' && Number.isNaN(Number(val))) {
          throw fieldTypeError(def.label);
        }
        result[def.fieldKey] = Number(val);
        break;
      case 'boolean':
        if (typeof val !== 'boolean') {
          throw fieldTypeError(def.label);
        }
        result[def.fieldKey] = val;
        break;
      case 'select':
        if (typeof val !== 'string') {
          throw fieldTypeError(def.label);
        }
        if (def.options?.length && !def.options.includes(val)) {
          throw new RpcException({
            code: 'VALIDATION_ERROR',
            message: `Invalid option for "${def.label}"`,
          });
        }
        result[def.fieldKey] = val;
        break;
      case 'date':
        if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          throw fieldTypeError(def.label);
        }
        result[def.fieldKey] = val;
        break;
      default:
        result[def.fieldKey] = val;
    }
  }

  for (const key of Object.keys(input)) {
    if (!definitions.some((d) => d.fieldKey === key)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Unknown custom field "${key}"`,
      });
    }
  }

  return result;
}

function fieldTypeError(label: string): RpcException {
  return new RpcException({
    code: 'VALIDATION_ERROR',
    message: `Invalid value for custom field "${label}"`,
  });
}
