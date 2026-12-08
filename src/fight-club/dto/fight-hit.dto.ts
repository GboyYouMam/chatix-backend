import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';

export class FightHitDto {
  @IsUUID()
  matchId: string;

  @IsUUID()
  promptId: string;

  @IsString()
  @Length(1, 1)
  k: string;

  // Client-measured ms from the prompt being shown to the press. Research data
  // only: never used for game rules, so a forged value cannot win a fight.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60_000)
  rt?: number;

  @IsOptional()
  @IsIn(['key', 'touch'])
  src?: 'key' | 'touch';
}
