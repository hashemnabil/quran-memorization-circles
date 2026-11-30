import { Body, Controller, Get, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsIn, IsString, Length } from 'class-validator';
import { Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

const groups = ['faith', 'worship', 'quran', 'manners', 'family', 'charity', 'dua', 'patience', 'trust', 'daily', 'dealings'];
const trim = Transform(({ value }) => typeof value === 'string' ? value.trim() : value);

class CreateHadithDto {
  @IsIn(groups) group!: string;
  @trim @IsString() @Length(1, 120) title!: string;
  @trim @IsString() @Length(1, 10000) quote!: string;
  @trim @IsString() @Length(1, 160) narrator!: string;
  @trim @IsString() @Length(1, 200) source!: string;
  @trim @IsString() @Length(1, 5000) meaning!: string;
}

@Controller('hadiths')
export class HadithController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list() {
    return this.prisma.hadith.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  }

  @Post()
  @Roles(Role.ADMIN, Role.FOUNDER)
  create(@Body() body: CreateHadithDto) {
    return this.prisma.hadith.create({ data: body });
  }
}
