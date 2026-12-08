import {
  Controller,
  Get,
  Header,
  ParseBoolPipe,
  ParseEnumPipe,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FightReactionLogService } from './fight-reaction-log.service';
import type { SummaryKind } from './fight-reaction-log.service';

const SUMMARY_KINDS = { player: 'player', symbol: 'symbol' } as const;

@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/fight-logs')
export class FightReactionLogController {
  constructor(private readonly logs: FightReactionLogService) {}

  @Get('matches')
  listMatches() {
    return this.logs.listMatches();
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="fight-reactions.csv"')
  @Header('Cache-Control', 'no-store')
  exportCsv(
    @Query('matchId', new ParseUUIDPipe({ optional: true })) matchId?: string,
    @Query('excel', new ParseBoolPipe({ optional: true })) excel?: boolean,
  ) {
    return this.logs.exportCsv(matchId, excel ?? false);
  }

  @Get('summary.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="fight-summary.csv"')
  @Header('Cache-Control', 'no-store')
  summaryCsv(
    @Query('by', new ParseEnumPipe(SUMMARY_KINDS)) by: SummaryKind,
    @Query('excel', new ParseBoolPipe({ optional: true })) excel?: boolean,
  ) {
    return this.logs.summaryCsv(by, excel ?? false);
  }
}
