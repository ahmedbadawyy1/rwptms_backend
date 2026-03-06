import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;
}

export interface IPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface IApiResponse<T> {
  success: true;
  data: T;
  meta?: IPaginationMeta;
  request_id?: string;
}

/** API success response shape (alias for IApiResponse) */
export type ApiResponseDto<T> = IApiResponse<T>;

export interface IErrorDetail {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  request_id?: string;
}

export interface ErrorResponseDto {
  success: false;
  error: IErrorDetail;
}
