import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, Length, MaxLength } from 'class-validator';

const asList = ({ value }: { value: unknown }) => (Array.isArray(value) ? value : value != null ? [value] : []);

/** A book outside the library, as the Goodreads detail and the Discover sheet know it. */
export class OutsideBookQueryDto {
  @IsString()
  @Length(1, 500)
  title!: string;

  @Transform(asList)
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  authors: string[] = [];

  @Transform(asList)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  genres: string[] = [];
}
