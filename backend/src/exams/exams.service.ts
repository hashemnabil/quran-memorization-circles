import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import {
  ExamRequestStatus,
  ExamResult,
  ExamStatus,
  NotificationType,
  Prisma,
  Role,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccessControlService } from '../common/services/access-control.service';
import { ActivityService } from '../common/services/activity.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser } from '../common/decorators';
import { EVALUATION_LABELS, evaluationFromScore } from '../common/grading';
import { calculateExamGrade } from './exam-scoring';
import { combinedPlan } from './combined-plan';
import { orderedExamPath, resolveExamPath, type ExamPathDecision } from './administrative-path';
import { ensureExamProgramme } from './ensure-exam-programme';
import { HistoricalExamDto } from './dto/exam.dto';
import {
  HIZB_PER_JUZ,
  describeSections,
  exactJuzFromHizb,
  juzFromHizb,
} from '../common/quran';
import { paginate } from '../common/dto/pagination.dto';
import { SCHOOL_TIME_ZONE } from '../common/school-time';
import {
  CreateExamRequestDto,
  CreateSectionDto,
  QueryExamRequestsDto,
  QueryExamsDto,
  RecordResultDto,
  ReviewExamRequestDto,
  ScheduleExamDto,
  UpdateExamDto,
  UpdateExamMilestoneDto,
  SetExamPathDto,
} from './dto/exam.dto';

// ============================================================================
// أنواع مساعدة
// ============================================================================

interface SectionWithStatus extends Omit<Prisma.ExamSectionGetPayload<{}>, 'createdAt' | 'updatedAt'> {
  isPassed: boolean;
  hasOpenRequest: boolean;
  eligible: boolean;
  reason: string | null;
  score: number | null;
}

interface EligibilityResult {
  passedCount: number;
  totalSections: number;
  hizbPassed: number;
  hizbTotal: number;
  juzEquivalent: number;
  juzTotal: number;
  requiredPassed: number;
  requiredTotal: number;
  direction: null;
  chains: Array<{
    direction: null;
    label: string;
    sections: Array<{
      id: string;
      name: string;
      code: string;
      order: number;
      kind: string;
    }>;
  }>;
  nextSection: { id: string; name: string; code: string; order: number; kind: string } | null;
  selectableSections: Array<{
    id: string;
    name: string;
    code: string;
    order: number;
    kind: string;
  }>;
  pendingSection: { id: string; name: string; order: number } | null;
  isComplete: boolean;
  progression: SectionWithStatus[];
  path: ReturnType<typeof resolveExamPath>;
  pathDecision: (ExamPathDecision & { updatedAt: Date }) | null;
}

// ============================================================================
// تضمينات Prisma
// ============================================================================

const REQUEST_INCLUDE = {
  preferredCommittee: { select: { id: true, number: true, heldAt: true, location: true } },
  student: {
    select: {
      id: true,
      code: true,
      fullName: true,
      userId: true,
      memorizedParts: true,
      circle: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
    },
  },
  section: {
    select: {
      id: true,
      name: true,
      code: true,
      order: true,
      kind: true,
      minScore: true,
    },
  },
  sections: {
    select: {
      section: {
        select: {
          id: true,
          name: true,
          code: true,
          order: true,
          kind: true,
          minScore: true,
        },
      },
    },
    orderBy: {
      section: {
        order: 'asc',
      },
    },
  },
  teacher: {
    select: {
      id: true,
      user: {
        select: {
          id: true,
          fullName: true,
        },
      },
    },
  },
  reviewedBy: {
    select: {
      id: true,
      fullName: true,
    },
  },
  exam: {
    select: {
      id: true,
      scheduledAt: true,
      status: true,
      result: true,
      score: true,
      evaluation: true,
    },
  },
} satisfies Prisma.ExamRequestInclude;

const EXAM_INCLUDE = {
  committee: true,
  student: {
    select: {
      id: true,
      code: true,
      fullName: true,
      memorizedParts: true,
      circle: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
    },
  },
  section: {
    select: {
      id: true,
      name: true,
      code: true,
      order: true,
      kind: true,
      minScore: true,
    },
  },
  sections: {
    select: {
      section: {
        select: {
          id: true,
          name: true,
          code: true,
          order: true,
          kind: true,
          minScore: true,
        },
      },
    },
    orderBy: {
      section: {
        order: 'asc',
      },
    },
  },
  examiner: {
    select: {
      id: true,
      fullName: true,
    },
  },
  gradedBy: {
    select: {
      id: true,
      fullName: true,
    },
  },
  request: {
    select: {
      id: true,
      teacher: {
        select: {
          user: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ExamInclude;

// ============================================================================
// الخدمة الرئيسية
// ============================================================================

@Injectable()
export class ExamsService {
  async removeUngraded(actor: AuthUser, id: string) {
    if (![Role.ADMIN, Role.SUPERVISOR, Role.TEACHER].includes(actor.role as any)) throw new ForbiddenException('حذف الموعد للمخولين بإدارة الطالب فقط');
    const removed = await this.prisma.$transaction(async tx => {
      const exam = await tx.exam.findUnique({ where: { id } });
      if (!exam) throw new NotFoundException('الاختبار غير موجود');
      await this.acl.assertStudentWriteAccess(actor, exam.studentId);
      // Graded history also drives independent milestone records and memorization totals.
      // It must be corrected through the result workflow, never removed as an appointment.
      const result = await tx.exam.deleteMany({ where: { id, status: { in: [ExamStatus.SCHEDULED, ExamStatus.CANCELLED] }, score: null, result: null, gradedAt: null } });
      if (!result.count) throw new ConflictException('لا يُحذف اختبار مرصود أو مكتمل؛ صحّح النتيجة من سجل الاختبارات للحفاظ على تقدم الطالب');
      if (exam.requestId) await tx.examRequest.updateMany({ where: { id: exam.requestId, status: ExamRequestStatus.SCHEDULED }, data: { status: ExamRequestStatus.PENDING } });
      return exam;
    });
    await this.activity.log({ userId: actor.id, action: 'EXAM_APPOINTMENT_DELETE', entityType: 'Exam', entityId: id, summary: 'حذف موعد اختبار غير مرصود وإعادة طلبه للانتظار', metadata: { studentId: removed.studentId, requestId: removed.requestId } });
    return { deleted: true, id };
  }
  async committeeGradingSettings(id: string, user?: AuthUser) {
    if (user?.role === Role.TEACHER) await this.assertExaminer(user.id, id);
    const committee=await this.prisma.examCommittee.findUnique({where:{id},select:{mistakePenalty:true,alertPenalty:true}});
    if(!committee)throw new NotFoundException('اللجنة غير موجودة');
    return committee;
  }
  async updateCommitteeGradingSettings(actor:AuthUser,id:string,dto:{mistakePenalty:number;alertPenalty:number}){
    if(actor.role!==Role.ADMIN)throw new ForbiddenException('إعدادات اللجنة للمخولين فقط');
    for(const value of [dto.mistakePenalty,dto.alertPenalty])if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>90)throw new BadRequestException('قيمة الخصم غير صالحة');
    const committee=await this.prisma.examCommittee.update({where:{id},data:{mistakePenalty:dto.mistakePenalty,alertPenalty:dto.alertPenalty},select:{mistakePenalty:true,alertPenalty:true}});
    await this.activity.log({userId:actor.id,action:'COMMITTEE_GRADING_SETTINGS',entityType:'ExamCommittee',entityId:id,summary:'تعديل خصم الأخطاء والتنبيهات للجنة'});
    return committee;
  }
  async gradingSettings() {
    const settings=await this.prisma.schoolSettings.findUnique({where:{id:'default'}});
    return {mistakePenalty:settings?.examMistakePenalty??1,alertPenalty:settings?.examAlertPenalty??0.5};
  }
  async updateGradingSettings(actor:AuthUser,dto:{mistakePenalty:number;alertPenalty:number}) {
    if(actor.role!==Role.ADMIN)throw new ForbiddenException('الإعدادات للإدارة فقط');
    for(const value of [dto.mistakePenalty,dto.alertPenalty]){
      if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>90)throw new BadRequestException('الخصم يجب أن يكون بين 0 و90');
    }
    const settings=await this.prisma.schoolSettings.upsert({where:{id:'default'},create:{id:'default',examMistakePenalty:dto.mistakePenalty,examAlertPenalty:dto.alertPenalty},update:{examMistakePenalty:dto.mistakePenalty,examAlertPenalty:dto.alertPenalty}});
    await this.activity.log({userId:actor.id,action:'EXAM_GRADING_SETTINGS',summary:'تعديل خصم الأخطاء والتنبيهات'});
    return {mistakePenalty:settings.examMistakePenalty,alertPenalty:settings.examAlertPenalty};
  }
  async recordHistorical(actor: AuthUser,dto: HistoricalExamDto) {
    if(actor.role!==Role.ADMIN)throw new ForbiddenException('إدخال النتائج القديمة للإدارة فقط');
    await this.acl.assertStudentWriteAccess(actor,dto.studentId);
    const committee=await this.prisma.examCommittee.findUnique({where:{id:dto.committeeId}});
    const section=await this.prisma.examSection.findUnique({where:{id:dto.sectionId}});
    if(!committee||!section||committee.heldAt.getTime()>Date.now())throw new BadRequestException('اختر لجنة سابقة ومقررًا صالحًا');
    if(dto.combinedStage&&!combinedPlan().some(row=>row.code===dto.combinedStage))throw new BadRequestException('مرحلة المجتمعة غير صالحة');
    const penalties=await this.committeeGradingSettings(dto.committeeId);
    const grading=dto.tajweed===undefined?undefined:calculateExamGrade({mistakes:dto.mistakes??0,alerts:dto.alerts??0,...penalties,tajweed:dto.tajweed});
    const score=grading?.score??dto.score;const passed=score>=80;
    const exam=await this.prisma.$transaction(async tx=>{
      const row=await tx.exam.create({data:{studentId:dto.studentId,sectionId:dto.sectionId,committeeId:committee.id,combinedStage:dto.combinedStage,scheduledAt:committee.heldAt,location:committee.location,status:'COMPLETED',score,grading,evaluation:evaluationFromScore(score),result:passed?'PASSED':'FAILED',notes:dto.notes,gradedById:actor.id,gradedAt:new Date(),sections:{create:{sectionId:section.id}}},include:EXAM_INCLUDE});
      if(!dto.combinedStage) {
        const previous=await tx.examMilestoneRecord.findUnique({where:{studentId_sectionId:{studentId:dto.studentId,sectionId:section.id}}});
        // A historical failure must never overwrite a later successful attempt.
        if(!previous?.examDate||previous.examDate<=committee.heldAt)await tx.examMilestoneRecord.upsert({where:{studentId_sectionId:{studentId:dto.studentId,sectionId:section.id}},create:{studentId:dto.studentId,sectionId:section.id,status:'COMPLETED',score,result:passed?'PASSED':'FAILED',examDate:committee.heldAt,updatedById:actor.id},update:{status:'COMPLETED',score,result:passed?'PASSED':'FAILED',examDate:committee.heldAt,updatedById:actor.id}});
      }
      return row;
    });
    await this.notifications.notifyStudent(dto.studentId,{type:NotificationType.EXAM_RESULT,title:'تم تسجيل نتيجة اختبار سابق',body:`لجنة ${committee.number}: ${score} / 100`});
    return exam;
  }
  private readonly logger = new Logger(ExamsService.name);
  private sectionsCache: any[] | null = null;
  private sectionsCacheTime: number = 0;
  private readonly CACHE_TTL = 60000; // 1 دقيقة

  constructor(
    private readonly prisma: PrismaService,
    private readonly acl: AccessControlService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
  ) {}

  // ==========================================================================
  // مساعدات عامة
  // ==========================================================================

  private parseDate(dateStr: string): Date {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) {
      throw new BadRequestException('تاريخ غير صالح');
    }
    return date;
  }

  private formatDateArabic(date: Date): string {
    return date.toLocaleString('ar-EG', {
      timeZone: SCHOOL_TIME_ZONE,
      dateStyle: 'full',
      timeStyle: 'short',
    });
  }

  private getDuplicateFields(existing: any, dto: CreateSectionDto): string[] {
    const fields = [];
    if (existing.name === dto.name) fields.push('الاسم');
    if (existing.code === dto.code) fields.push('الرمز');
    if (existing.order === dto.order) fields.push('الترتيب');
    return fields;
  }

  // ==========================================================================
  // Cache للمقررات
  // ==========================================================================

  private async getCachedSections() {
    const now = Date.now();
    if (this.sectionsCache && now - this.sectionsCacheTime < this.CACHE_TTL) {
      return this.sectionsCache;
    }

    await ensureExamProgramme(this.prisma);
    this.sectionsCache = await this.prisma.examSection.findMany({
      where: { isActive: true },
      orderBy: { order: 'asc' },
    });
    this.sectionsCacheTime = now;
    return this.sectionsCache;
  }

  private clearCache() {
    this.sectionsCache = null;
    this.sectionsCacheTime = 0;
  }

  // ==========================================================================
  // المقررات (Sections)
  // ==========================================================================

  async sections() {
    return this.getCachedSections();
  }

  async createSection(actor: AuthUser, dto: CreateSectionDto) {
    const existing = await this.prisma.examSection.findFirst({
      where: {
        OR: [{ code: dto.code }, { order: dto.order }, { name: dto.name }],
      },
      select: { id: true, name: true, code: true, order: true },
    });

    if (existing) {
      const duplicateFields = this.getDuplicateFields(existing, dto);
      throw new ConflictException(`يوجد تعارض في: ${duplicateFields.join('، ')}`);
    }

    const section = await this.prisma.examSection.create({
      data: {
        name: dto.name,
        code: dto.code,
        order: dto.order,
        kind: dto.kind ?? 'HIZB',
        isRequired: dto.isRequired ?? true,
        minScore: dto.minScore ?? 80,
        pagesCount: dto.pagesCount,
        description: dto.description,
      },
    });

    this.clearCache();

    await this.activity.log({
      userId: actor.id,
      action: 'EXAM_SECTION_CREATE',
      summary: `إضافة مقرر اختبار: ${section.name}`,
      entityType: 'ExamSection',
      entityId: section.id,
    });

    return section;
  }

  // ==========================================================================
  // أهلية الطالب للاختبار - المكان الرئيسي للتعديل
  // ==========================================================================

  /**
   * يحدد المقررات التي يستطيع الطالب طلب اختبارها.
   * يتحقق من التسلسل الإلزامي للأحزاب والأجزاء.
   * المقرر متاح فقط بعد اجتياز جميع المقررات الإلزامية السابقة، وبشرط:
   * 1. أن يكون المقرر فعالاً.
   * 2. ألا يكون الطالب قد اجتازه مسبقاً.
   * 3. ألا يكون عليه طلب اختبار قائم.
   */
  async milestoneRecords(user: AuthUser, studentId: string) {
    await this.acl.assertStudentAccess(user, studentId);
    const [records,exams]=await Promise.all([
      this.prisma.examMilestoneRecord.findMany({
        where:{studentId},include:{section:{select:{id:true,name:true,code:true,order:true,kind:true,minScore:true}}},orderBy:{section:{order:'asc'}},
      }),
      this.prisma.exam.findMany({where:{studentId,combinedStage:{not:null}},orderBy:[{updatedAt:'desc'},{createdAt:'desc'}]}),
    ]);
    const seen=new Set<string>();
    const combined=exams.flatMap(exam=>{
      if(seen.has(exam.combinedStage!))return [];
      seen.add(exam.combinedStage!);
      const meta=(exam.grading as any)?.adminCombinedMilestone;
      const stage=combinedPlan().find(row=>row.code===exam.combinedStage);
      if(!meta||!stage)return [];
      return [{id:exam.id,studentId,sectionId:exam.sectionId,status:meta.status,result:exam.result,score:exam.score,
        requestedAt:meta.requestedAt,examDate:meta.examDate,examinerName:meta.examinerName,note:exam.notes,
        section:{id:stage.code,code:stage.code,name:stage.label,order:stage.at,kind:'COMBINED',minScore:80}}];
    });
    return [...records,...combined];
  }

  private async milestoneGrade(dto:UpdateExamMilestoneDto, previous?:any) {
    if(dto.status!=='COMPLETED'||dto.tajweed===undefined)return undefined;
    const stored=previous?.grading;
    const penalties=typeof stored?.mistakePenalty==='number'&&typeof stored?.alertPenalty==='number'
      ?{mistakePenalty:stored.mistakePenalty,alertPenalty:stored.alertPenalty}
      :previous?.committeeId?await this.committeeGradingSettings(previous.committeeId):await this.gradingSettings();
    try{return calculateExamGrade({mistakes:dto.mistakes??0,alerts:dto.alerts??0,tajweed:dto.tajweed,...penalties});}
    catch{throw new BadRequestException('قيم الأخطاء أو التنبيهات أو الأحكام غير صالحة');}
  }

  async updateCombinedMilestone(actor:AuthUser,studentId:string,stageCode:string,dto:UpdateExamMilestoneDto){
    if(actor.role!==Role.ADMIN)throw new ForbiddenException('تعديل سجل المجتمعة متاح للإدارة فقط');
    const stage=combinedPlan().find(row=>row.code===stageCode);
    if(!stage)throw new BadRequestException('مرحلة المجتمعة غير صالحة');
    const student=await this.acl.assertStudentWriteAccess(actor,studentId);
    await this.getCachedSections();
    const section=await this.prisma.examSection.findFirst({where:{code:`JUZ-${String(stage.fromJuz).padStart(2,'0')}`,isActive:true}});
    if(!section)throw new NotFoundException('مقرر الجزء غير موجود');
    const saved=await this.prisma.$transaction(async tx=>{
      // Serialize administrative edits of the same student's combined stage.
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${`combined-milestone:${studentId}:${stageCode}`}))) AS locked`;
      const previous=await tx.exam.findFirst({where:{studentId,combinedStage:stageCode},orderBy:[{updatedAt:'desc'},{createdAt:'desc'}]});
      const calculated=await this.milestoneGrade(dto,previous);
      const score=dto.status==='COMPLETED'?(calculated?.score??dto.score??80):null;
      const active=await tx.examRequest.findMany({where:{studentId,combinedStage:stageCode,status:{in:['PENDING','SCHEDULED']}}});
      const requestIds=[...new Set([...active.map(row=>row.id),...(previous?.requestId?[previous.requestId]:[])])];
      const grading=!calculated&&dto.score!=null&&dto.score!==previous?.score?{}:previous?.grading&&typeof previous.grading==='object'&&!Array.isArray(previous.grading)?previous.grading:{};
      const data={
        requestId:dto.status==='REQUESTED'||dto.status==='NOT_REQUESTED'?null:previous?.requestId??active[0]?.id??null,
        status:dto.status==='COMPLETED'?ExamStatus.COMPLETED:dto.status==='SCHEDULED'?ExamStatus.SCHEDULED:ExamStatus.CANCELLED,
        score,result:score===null?null:score>=80?ExamResult.PASSED:ExamResult.FAILED,
        evaluation:score===null?null:evaluationFromScore(score),
        scheduledAt:dto.examDate?this.parseDate(dto.examDate):previous?.scheduledAt??new Date(),
        gradedById:score===null?null:actor.id,gradedAt:score===null?null:new Date(),notes:dto.note??null,
        mistakes:calculated?.mistakes??previous?.mistakes??null,
        grading:{...grading,...calculated,adminCombinedMilestone:{status:dto.status,requestedAt:dto.requestedAt??null,examDate:dto.examDate??null,examinerName:dto.examinerName??null,updatedById:actor.id}},
      };
      const exam=previous?await tx.exam.update({where:{id:previous.id},data}):await tx.exam.create({data:{studentId,sectionId:section.id,combinedStage:stageCode,...data}});
      await tx.examRequest.updateMany({where:{id:{in:requestIds}},data:{status:dto.status==='COMPLETED'?'COMPLETED':dto.status==='SCHEDULED'?'SCHEDULED':dto.status==='REQUESTED'?'PENDING':'CANCELLED'}});
      if(dto.status==='REQUESTED'&&!requestIds.length)await tx.examRequest.create({data:{studentId,sectionId:section.id,teacherId:await this.resolveTeacherId(actor,student.circleId),combinedStage:stageCode,note:dto.note??null,...(dto.requestedAt?{createdAt:this.parseDate(dto.requestedAt)}:{})}});
      return exam;
    });
    await this.activity.log({userId:actor.id,action:'EXAM_COMBINED_MILESTONE_OVERRIDE',summary:`تعديل سجل ${stage.label} للطالب ${studentId}: ${dto.status}`,entityType:'Exam',entityId:saved.id});
    return saved;
  }
  async updateMilestoneRecord(actor: AuthUser, studentId: string, sectionId: string, dto: UpdateExamMilestoneDto) {
    if (actor.role !== Role.ADMIN) {
      throw new ForbiddenException('تعديل السجل اليدوي للمقررات متاح للإدارة فقط');
    }
    const student = await this.prisma.student.findFirst({ where: { id: studentId, deletedAt: null }, select: { id: true } });
    if (!student) throw new NotFoundException('الطالب غير موجود');
    await this.getCachedSections();
    const section = await this.prisma.examSection.findFirst({ where: { OR: [{ id: sectionId }, { code: sectionId }], isActive: true } });
    if (!section) throw new NotFoundException('مقرر الاختبار غير موجود');
    // Progression may omit locked sections; accept the stable row code and persist its real ID.
    sectionId = section.id;

    // A manual "completed" milestone must be reflected in the official exam
    // history as well as the progression/profile aggregates.
    const examDate = dto.examDate ? this.parseDate(dto.examDate) : new Date();

    const saved = await this.prisma.$transaction(async (tx) => {
      const previous = dto.status === 'COMPLETED' ? await tx.exam.findFirst({where:{studentId,sectionId,combinedStage:null},orderBy:{scheduledAt:'desc'},include:{sections:true}}) : null;
      const calculated = await this.milestoneGrade(dto,previous);
      const completedScore = dto.status === 'COMPLETED' ? (calculated?.score ?? dto.score ?? section.minScore) : null;
      const completedResult = completedScore === null ? null : completedScore >= 80 ? ExamResult.PASSED : ExamResult.FAILED;
      const milestone = await tx.examMilestoneRecord.upsert({
        where: { studentId_sectionId: { studentId, sectionId } },
        create: {
          studentId, sectionId, status: dto.status, result: completedResult, score: completedScore,
          requestedAt: dto.requestedAt ? this.parseDate(dto.requestedAt) : null,
          examDate: dto.examDate ? this.parseDate(dto.examDate) : null,
          examinerName: dto.examinerName ?? null, note: dto.note ?? null, updatedById: actor.id,
        },
        update: {
          status: dto.status, result: completedResult, score: completedScore,
          requestedAt: dto.requestedAt ? this.parseDate(dto.requestedAt) : null,
          examDate: dto.examDate ? this.parseDate(dto.examDate) : null,
          examinerName: dto.examinerName ?? null, note: dto.note ?? null, updatedById: actor.id,
        },
        include: { section: true },
      });

      if (dto.status === 'COMPLETED' && completedScore !== null && completedResult !== null) {
        const existingManualExam = previous && (previous.sections?.length??0)<=1 ? previous : null;
        const examData = {
          scheduledAt: examDate,
          status: ExamStatus.COMPLETED,
          score: completedScore,
          ...(calculated?{grading:calculated,mistakes:calculated.mistakes}:previous&&dto.score!=null&&dto.score!==previous.score?{grading:Prisma.DbNull,mistakes:null}:{}),
          evaluation: evaluationFromScore(completedScore),
          result: completedResult,
          notes: dto.note ?? null,
          gradedById: actor.id,
          gradedAt: new Date(),
        };
        if (existingManualExam) {
          await tx.exam.update({ where: { id: existingManualExam.id }, data: examData });
          if(existingManualExam.requestId)await tx.examRequest.update({where:{id:existingManualExam.requestId},data:{status:ExamRequestStatus.COMPLETED}});
        } else {
          await tx.exam.create({
            data: { studentId, sectionId, ...examData },
          });
        }
      }

      await this.updateStudentMemorization(tx, studentId);
      return milestone;
    });

    this.clearCache();
    await this.activity.log({
      userId: actor.id, action: 'EXAM_MILESTONE_OVERRIDE',
      summary: `تعديل سجل اختبار ${saved.section.name} للطالب ${studentId}: ${dto.status}`,
      entityType: 'ExamMilestoneRecord', entityId: saved.id,
    });
    return saved;
  }

  async eligibility(
    user: AuthUser, studentId: string, db: Prisma.TransactionClient = this.prisma,
    proposed?: ExamPathDecision | null, ignorePending = false,
  ): Promise<EligibilityResult> {
    await this.acl.assertStudentAccess(user, studentId);
    await this.getCachedSections();

    // ✅ تشخيص المشكلة - سجل البيانات

    const [sections, passed, openWork, pathDecision, history] = await Promise.all([
      db.examSection.findMany({
        where: { isActive: true },
        orderBy: { order: 'asc' },
        select: {
          id: true,
          name: true,
          code: true,
          order: true,
          kind: true,
          isRequired: true,
          minScore: true,
          pagesCount: true,
          description: true,
          isActive: true,
        },
      }),
      
      // Individual section eligibility excludes combined exam grades.
      db.exam.findMany({
        where: {
          studentId, combinedStage:null,
          status: ExamStatus.COMPLETED,
          result: ExamResult.PASSED,
          // ✅ تأكد من وجود درجة
          score: {
            not: null,
          },
        },
        select: {
          sectionId: true,
          score: true,
          gradedAt: true,
          sections: {
            select: {
              sectionId: true,
            },
          },
        },
      }),
      
      // ✅ الطلبات القائمة فقط (ليست مكتملة)
      db.examRequest.findMany({
        where: {
          studentId,
          status: {
            in: [ExamRequestStatus.PENDING, ExamRequestStatus.SCHEDULED],
          },
        },
        select: {
          sectionId: true,
          combinedStage: true,
          status: true,
          sections: {
            select: {
              sectionId: true,
            },
          },
        },
      }),
      db.examPathOverride.findUnique({ where: { studentId } }),
      db.exam.findMany({
        where: { studentId, status: { in: [ExamStatus.COMPLETED, ExamStatus.ABSENT, ExamStatus.SCHEDULED] } },
        select: { combinedStage: true, status: true, result: true, section: { select: { code: true } },
          sections: { select: { section: { select: { code: true } } } } },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    // ✅ تشخيص المشكلة - سجل النتائج

    // ✅ تأكد من أن passedIds تحتوي على المعرفات الصحيحة فقط
    const manualRecords = await db.examMilestoneRecord.findMany({
      where: { studentId },
      select: { sectionId: true, status: true, result: true, score: true },
    });
    const manualOpenIds = new Set(manualRecords.filter((record) => record.status === 'REQUESTED' || record.status === 'SCHEDULED').map((record) => record.sectionId));

    const passedIds = new Set(
      passed.flatMap((p) => {
        const ids = [p.sectionId];
        if (p.sections && p.sections.length > 0) {
          ids.push(...p.sections.map((x) => x.sectionId));
        }
        return ids;
      }),
    );
    for (const record of manualRecords) {
      if (record.status === 'COMPLETED' && record.result !== ExamResult.FAILED) {
        // A manually completed milestone counts as passed, even if it has no
        // linked Exam row (the admin's manual status is the source of truth).
        passedIds.add(record.sectionId);
      } else if (record.status === 'COMPLETED' && record.result === ExamResult.FAILED) {
        // Only an explicit recorded failure overrides an actual exam pass.
        // NOT_REQUESTED / REQUESTED / SCHEDULED records must not erase a pass
        // already recorded by the exam workflow.
        passedIds.delete(record.sectionId);
      }
    }

    // ✅ تأكد من أن openIds تحتوي على المعرفات الصحيحة فقط
    const openIds = new Set(
      openWork.filter(o => !o.combinedStage).flatMap((o) => {
        const ids = [o.sectionId];
        if (o.sections && o.sections.length > 0) {
          ids.push(...o.sections.map((x) => x.sectionId));
        }
        return ids;
      }),
    );
    manualOpenIds.forEach((id) => openIds.add(id));
    const actualPassed = new Set(sections.filter(section => passedIds.has(section.id)).map(section => section.code));
    const completedCodes = new Set(sections.filter(section => manualRecords.some(record =>
      record.sectionId === section.id && record.status === 'COMPLETED')).map(section => section.code));
    const pendingCodes = new Set(ignorePending ? [] : [
      ...sections.filter(section => openIds.has(section.id)).map(section => section.code),
      ...openWork.flatMap(request => request.combinedStage ? [request.combinedStage] : []),
    ]);
    const seenCombined = new Set<string>();
    for (const exam of history) {
      const codes = exam.combinedStage ? [exam.combinedStage] : [exam.section.code, ...exam.sections.map(row => row.section.code)];
      if (exam.status === ExamStatus.SCHEDULED) {
        if (!ignorePending) codes.forEach(code => pendingCodes.add(code));
      } else {
        codes.forEach(code => completedCodes.add(code));
      }
      if (exam.combinedStage && !seenCombined.has(exam.combinedStage)) {
        seenCombined.add(exam.combinedStage);
        if (exam.result === ExamResult.PASSED && exam.status === ExamStatus.COMPLETED) actualPassed.add(exam.combinedStage);
      }
    }
    const decision = proposed === undefined ? pathDecision : proposed;
    const path = resolveExamPath(orderedExamPath(sections), decision, actualPassed, completedCodes, pendingCodes);
    const pathStatuses = new Map(path.map(row => [row.code, row.status]));

    // ✅ تشخيص المشكلة - سجل المعرفات

    // ✅ إذا كان هناك مقررات مجتازة ولكن الطالب لم يقدم أي اختبار، هذا يعني وجود خطأ
    if (passedIds.size > 0 && passed.length === 0) {
      this.logger.warn('Exam progression data needs administrative review');
    }

    const progression = sections.map((section) => {
      const isPassed = passedIds.has(section.id);
      const isOpen = openIds.has(section.id);

      const previousRequired = sections.filter((candidate) =>
        candidate.isRequired && candidate.order < section.order,
      );
      const sequenceUnlocked = previousRequired.every((candidate) => passedIds.has(candidate.id));
      const eligible = decision ? pathStatuses.get(section.code) === 'AVAILABLE' : sequenceUnlocked && !isPassed && !isOpen;
      let reason: string | null = null;

      if (isPassed) {
        reason = 'تم اجتياز هذا المقرر مسبقاً';
      } else if (isOpen) {
        reason = 'يوجد طلب اختبار قائم لهذا المقرر';
      } else if (pathStatuses.get(section.code) === 'SKIPPED') {
        reason = 'متجاوز إدارياً';
      } else if (pathStatuses.get(section.code) === 'ADMIN_PASSED') {
        reason = 'مجتاز إدارياً';
      } else if (!eligible) {
        reason = 'هذا المقرر مقفل حتى اجتياز المقررات السابقة في التسلسل';
      }

      return {
        ...section,
        isPassed,
        hasOpenRequest: isOpen,
        eligible,
        reason,
        score:
          manualRecords.find((record) => record.sectionId === section.id)?.score ??
          passed.find(
            (p) =>
              p.sectionId === section.id ||
              (p.sections && p.sections.some((x) => x.sectionId === section.id)),
          )?.score ?? null,
      };
    });

    const pendingSection = progression.find((p) => p.hasOpenRequest) ?? null;

    const hizbSections = sections.filter((section) => section.kind === 'HIZB');
    const juzSections = sections.filter((section) => section.kind === 'JUZ');
    const hizbPassed = hizbSections.filter((section) => passedIds.has(section.id)).length;

    // كل المقررات التي يستطيع الطالب اختيارها
    const selectableSections = progression
      .filter((p) => p.eligible)
      .map((p) => ({
        id: p.id,
        name: p.name,
        code: p.code,
        order: p.order,
        kind: p.kind,
      }));

    // ✅ تشخيص المشكلة - سجل المقررات القابلة للاختيار

    return {
      passedCount: passedIds.size,
      totalSections: sections.length,
      hizbPassed,
      hizbTotal: hizbSections.length,
      juzEquivalent: juzFromHizb(hizbPassed),
      juzTotal: juzSections.length,
      requiredPassed: passedIds.size,
      requiredTotal: sections.length,
      direction: null,
      chains: [
        {
          direction: null,
          label: 'جميع المقررات المتاحة للاختيار',
          sections: selectableSections,
        },
      ],
      nextSection: selectableSections[0] ?? null,
      selectableSections,
      pendingSection: pendingSection
        ? {
            id: pendingSection.id,
            name: pendingSection.name,
            order: pendingSection.order,
          }
        : null,
      isComplete: decision ? path.slice(path.findIndex(row => row.code === decision.stageCode)).every(row => row.status === 'PASSED' || row.status === 'ADMIN_PASSED') : passedIds.size === sections.length,
      progression,
      path,
      pathDecision,
    };
  }

  private async lockStudentExamPath(tx: Prisma.TransactionClient, studentId: string) {
    await tx.$queryRaw`SELECT "id" FROM "students" WHERE "id" = ${studentId} FOR UPDATE`;
  }

  async setExamPath(actor: AuthUser, studentId: string, dto: SetExamPathDto) {
    if (!this.acl.isAdmin(actor)) throw new ForbiddenException('تعديل المسار متاح للإدارة فقط');
    const student = await this.acl.assertStudentWriteAccess(actor, studentId);
    await this.getCachedSections();
    const outcome = await this.prisma.$transaction(async tx => {
      await this.lockStudentExamPath(tx, studentId);
      const current = await this.eligibility(actor, studentId, tx);
      if ((current.pathDecision?.updatedAt.toISOString() ?? 'none') !== dto.expectedRevision) {
        throw new ConflictException('تغيّر المسار. أعد تحميله قبل التأكيد');
      }
      let decision: ExamPathDecision | null = null;
      if (dto.mode !== 'RESET') {
        const stage = current.path.find(row => row.code === dto.stageCode);
        if (!stage || stage.status === 'PASSED') throw new BadRequestException('اختر اختباراً صالحاً دون تغيير نتيجة فعلية');
        decision = { stageCode: stage.code, mode: dto.mode };
      }
      const next = await this.eligibility(actor, studentId, tx, decision, true);
      const skippedCodes = next.path.filter(row => row.status === 'SKIPPED').map(row => row.code);
      if (JSON.stringify(skippedCodes) !== JSON.stringify(dto.skippedCodes)) {
        throw new ConflictException('تغيّرت قائمة الاختبارات المتجاوزة. أعد تحميل المسار قبل التأكيد');
      }
      const available = new Set(next.path.filter(row => row.status === 'AVAILABLE').map(row => row.code));
      const openRequests = await tx.examRequest.findMany({
        where: { studentId, status: { in: [ExamRequestStatus.PENDING, ExamRequestStatus.SCHEDULED] } },
        select: { id: true, status: true, combinedStage: true, section: { select: { code: true } },
          sections: { select: { section: { select: { code: true } } } } },
      });
      const scheduled = await tx.exam.findMany({
        where: { studentId, status: ExamStatus.SCHEDULED },
        select: { combinedStage: true, section: { select: { code: true } },
          sections: { select: { section: { select: { code: true } } } } },
      });
      const conflictsWithPath = (row: typeof scheduled[number]) => row.combinedStage
        ? !available.has(row.combinedStage)
        : [row.section, ...row.sections.map(entry => entry.section)].some(section => !available.has(section.code));
      const affected = openRequests.filter(conflictsWithPath);
      if (affected.some(row => row.status === ExamRequestStatus.SCHEDULED) ||
          scheduled.some(conflictsWithPath)) {
        throw new ConflictException('يوجد اختبار مجدول يتعارض مع المسار الجديد. عالج جدولته أولاً');
      }
      const cancelledIds = affected.map(row => row.id);
      await tx.examRequest.updateMany({
        where: { id: { in: cancelledIds }, status: ExamRequestStatus.PENDING },
        data: { status: ExamRequestStatus.CANCELLED, reviewedAt: new Date(), reviewedById: actor.id, reviewNote: 'أُلغي بسبب تعديل مسار الاختبارات' },
      });
      if (decision) {
        await tx.examPathOverride.upsert({ where: { studentId }, create: { studentId, ...decision }, update: decision });
      } else {
        await tx.examPathOverride.deleteMany({ where: { studentId } });
      }
      await tx.activityLog.create({ data: {
        userId: actor.id, action: 'EXAM_PATH_CHANGED', entityType: 'Student', entityId: studentId,
        summary: `تعديل مسار اختبارات ${student.fullName}`,
        metadata: { previous: current.pathDecision ? {
          stageCode: current.pathDecision.stageCode, mode: current.pathDecision.mode,
        } : null, next: decision, skippedCodes, cancelledIds },
      } });
      return { skippedCodes, cancelledIds };
    });
    if (outcome.cancelledIds.length) {
      await this.notifications.notifyStudent(studentId, {
        type: NotificationType.EXAM_REQUEST, title: 'تغيّر مسار اختباراتك',
        body: 'أُلغيت الطلبات التي تتعارض مع المسار الجديد. راجع صفحة الاختبارات',
      }).catch(error => this.logger.warn(String(error)));
    }
    return outcome;
  }

  async requestCommittees() {
    const committees = await this.prisma.examCommittee.findMany({
      where: { heldAt: { gt: new Date() } }, orderBy: { heldAt: 'asc' },
      select: { id: true, number: true, heldAt: true, location: true, members: true },
    });
    return committees.map(({ members, ...committee }) => ({
      ...committee,
      members: (Array.isArray(members) ? members : []).flatMap(member =>
        member && typeof member === 'object' && 'name' in member && typeof member.name === 'string'
          ? [{ name: member.name }] : []),
    }));
  }

  // ==========================================================================
  // التحقق من أهلية مقرر واحد
  // ==========================================================================

  /**
   * فحص مقرر واحد.
   * يفرض التسلسل على أول مقرر في الطلب الجماعي.
   * ويمنع:
   * - مقرر غير موجود.
   * - مقرر اجتازه الطالب.
   * - مقرر عليه طلب اختبار قائم.
   */
  private async fetchActiveSections(sectionIds: string[], db: Prisma.TransactionClient = this.prisma) {
    const sections = await db.examSection.findMany({
      where: {
        id: { in: sectionIds },
        isActive: true,
      },
      orderBy: { order: 'asc' },
    });

    if (sections.length !== sectionIds.length) {
      throw new BadRequestException('أحد المقررات المحددة غير موجود');
    }
    return sections;
  }

  private async validateAllSectionsEligibility(
    sections: Array<{ id: string; order: number; code: string }>, actor: AuthUser,
    state: EligibilityResult,
  ) {
    try {
      for(let index=1;index<sections.length;index++){
        if(sections[index].order!==sections[index-1].order+1)throw new BadRequestException('المقررات المطلوبة يجب أن تكون متتابعة دون تخطي');
      }
      // Use the same authoritative state returned to the table. In particular,
      // combined exam grades must not count as independent passes for their anchor juz.
      for(let index=0;index<sections.length;index++){
        const section=state.progression.find(row=>row.id===sections[index].id);
        if(!section)throw new BadRequestException('المقرر المحدد غير موجود أو غير مفعّل');
        if(section.isPassed)throw new ConflictException(`الطالب اجتاز ${section.name} مسبقًا`);
        if(section.hasOpenRequest)throw new ConflictException('يوجد طلب اختبار قائم لهذا المقرر');
        if ((state.pathDecision || actor.role === Role.STUDENT) &&
            state.path.find(row => row.code === section.code)?.status !== 'AVAILABLE') {
          throw new ConflictException('هذا الاختبار غير متاح للتقديم حسب المسار');
        }
        // Later selected sections belong to the same consecutive request; the
        // first section still requires every earlier mandatory section to be passed.
        if(index===0&&!section.eligible)throw new ConflictException(section.reason||'يجب اجتياز المقررات السابقة أولًا');
      }
    } catch(error) {
      if(error instanceof BadRequestException||error instanceof ConflictException||error instanceof ForbiddenException){
        this.logger.warn(`رفض طلب الاختبار: ${error.message}`);
      }else{
        this.logger.error('تعذر التحقق من أهلية طلب الاختبار',error instanceof Error?error.stack:String(error));
      }
      throw error;
    }
  }
  private validateStudentStatus(student: any) {
    if (!student.circleId) {
      throw new BadRequestException('الطالب غير مسجل في حلقة');
    }
    if (student.status === 'SUSPENDED') {
      throw new BadRequestException('لا يمكن تقديم طلب اختبار لطالب موقوف');
    }
    if (student.status === 'ACTIVITY') {
      throw new BadRequestException('لا يمكن تقديم طلب اختبار لطالب في برنامج النشاط');
    }
  }

  // ==========================================================================
  // طلبات الاختبار
  // ==========================================================================

  async requestExam(actor: AuthUser, dto: CreateExamRequestDto) {
    const student = await (actor.role === Role.STUDENT
      ? this.acl.assertStudentAccess(actor, dto.studentId)
      : this.acl.assertStudentWriteAccess(actor, dto.studentId));
    this.validateStudentStatus(student);
    const teacherId = await this.resolveTeacherId(actor, student.circleId);
    await this.getCachedSections();
    const request = await this.prisma.$transaction(async tx => {
      await this.lockStudentExamPath(tx, dto.studentId);
      const state = await this.eligibility(actor, dto.studentId, tx);
      if (actor.role === Role.STUDENT && !dto.preferredCommitteeId) {
        throw new BadRequestException('اختر رقم اللجنة');
      }
      if (dto.preferredCommitteeId && !await tx.examCommittee.findFirst({
        where: { id: dto.preferredCommitteeId, heldAt: { gt: new Date() } }, select: { id: true },
      })) {
        throw new BadRequestException('اللجنة المختارة غير متاحة');
      }
      let sectionIds = [...new Set(dto.sectionIds ?? [])];
      if (dto.combinedStage) {
        const available = state.path.find(row => row.code === dto.combinedStage)?.status === 'AVAILABLE';
        if ((state.pathDecision || actor.role === Role.STUDENT) && !available) {
          throw new ConflictException('هذه المجتمعة غير متاحة للتقديم حسب المسار');
        }
        sectionIds = await this.combinedSections(dto.studentId, dto.combinedStage, tx, Boolean(state.pathDecision));
      } else if (!sectionIds.length || (actor.role === Role.STUDENT && sectionIds.length !== 1)) {
        throw new BadRequestException('اختر الاختبار المتاح للتقديم');
      }
      const sections = await this.fetchActiveSections(sectionIds, tx);
      if (!dto.combinedStage) await this.validateAllSectionsEligibility(sections, actor, state);
      return tx.examRequest.create({
        data: {
          studentId: dto.studentId,
          sectionId: sections[0].id,
          teacherId,
          note: dto.note,
          combinedStage: dto.combinedStage,
          preferredCommitteeId: dto.preferredCommitteeId,
          sections: { create: sections.map(section => ({ sectionId: section.id })) },
        },
        include: REQUEST_INCLUDE,
      });
    });
    const label = this.requestLabel(request);

    const inboxLink = actor.role === Role.STUDENT ? '/student#student-exams' : `/exams/requests/${request.id}`;
    const sideEffects = await Promise.allSettled([
      this.notifications.notifyRoles([Role.ADMIN], {
      type: NotificationType.EXAM_REQUEST,
      title: 'طلب اختبار جديد',
      body: `طلب اختبار الطالب ${student.fullName} في ${label}`,
      link: `/exams/requests/${request.id}`,
      }),
      this.activity.log({
      userId: actor.id,
      action: 'EXAM_REQUEST',
      summary: `طلب اختبار الطالب ${student.fullName} في ${label}`,
      entityType: 'ExamRequest',
      entityId: request.id,
      }),
      this.notifications.notify({ userId: actor.id, type: NotificationType.EXAM_REQUEST,
        title: 'تم تقديم الطلب', body: 'الطلب بانتظار المراجعة', link: inboxLink }),
      ...(actor.role !== Role.STUDENT ? [this.notifications.notifyStudent(request.studentId, {
        type: NotificationType.EXAM_REQUEST, title: 'تم تقديم طلب بخصوصك',
        body: 'الطلب بانتظار المراجعة', data: { requestId: request.id },
      })] : []),
    ]);
    if (sideEffects.some(result => result.status === 'rejected')) {
      this.logger.warn(`Exam request ${request.id} saved, but a follow-up operation failed`);
    }
    return request;
  }

  // ==========================================================================
  // التسميات (Labels)
  // ==========================================================================

  private sectionsLabel(sections: { name: string; order: number }[]) {
    return `"${describeSections(sections)}"`;
  }

  private async combinedSections(
    studentId: string, code: string, db: Prisma.TransactionClient = this.prisma, administrativePath = false,
  ) {
    const stage = combinedPlan().find(row => row.code === code);
    if (!stage) throw new BadRequestException('مرحلة المجتمعة غير صالحة');
    await this.getCachedSections();
    const allExams=await db.exam.findMany({where:{studentId},include:{section:true},orderBy:[{updatedAt:'desc'},{createdAt:'desc'}]});
    const latestCombined=new Map<string,(typeof allExams)[number]>();
    for(const exam of allExams)if(exam.combinedStage&&!latestCombined.has(exam.combinedStage))latestCombined.set(exam.combinedStage,exam);
    const completed=allExams.filter(exam=>exam.status==='COMPLETED'&&exam.result==='PASSED'&&(!exam.combinedStage||latestCombined.get(exam.combinedStage)?.id===exam.id));
    if(latestCombined.get(code)?.status==='SCHEDULED')throw new ConflictException('يوجد اختبار مجدول لهذه المجتمعة');
    const records = await db.examMilestoneRecord.findMany({where:{studentId,status:'COMPLETED',result:'PASSED'},include:{section:true}});
    const passed = new Set([...records.map(row=>row.section.code), ...completed.filter(row=>!row.combinedStage).map(row=>row.section.code)]);
    if (!administrativePath) {
      for (let juz=stage.fromJuz;juz<=stage.toJuz;juz++) if (!passed.has(`JUZ-${String(juz).padStart(2,'0')}`)) throw new BadRequestException('يجب اجتياز اختبارات الأجزاء المطلوبة قبل المجتمعة');
      if (stage.prerequisite && !completed.some(row=>row.combinedStage===stage.prerequisite)) throw new BadRequestException('يجب اجتياز مرحلة المجتمعة السابقة أولًا');
    }
    if (await db.examRequest.count({where:{studentId,combinedStage:code,status:{in:['PENDING','SCHEDULED']}}})) throw new ConflictException('يوجد طلب مفتوح لهذه المجتمعة');
    if (completed.some(row=>row.combinedStage===code)) throw new ConflictException('اجتاز الطالب هذه المجتمعة بالفعل');
    const codes = Array.from({length:stage.toJuz-stage.fromJuz+1},(_,index)=>`JUZ-${String(stage.fromJuz+index).padStart(2,'0')}`);
    const sections = await db.examSection.findMany({where:{code:{in:codes},isActive:true}});
    if (sections.length!==codes.length) throw new BadRequestException('مقررات الأجزاء غير مكتملة؛ راجع الإدارة');
    return sections.map(row=>row.id);
  }

  private examLabel(exam: {
    section: { name: string; order: number };
    sections?: { section: { name: string; order: number } }[];
  }) {
    const all = exam.sections?.length
      ? exam.sections.map((x) => x.section)
      : [exam.section];
    return describeSections(all);
  }

  private requestLabel(request: any) {
    if(request.combinedStage)return combinedPlan().find(row=>row.code===request.combinedStage)?.label||'مجتمعة';
    const manual: string[] = [];
    if (request.requestedHizb != null) manual.push(`حزب ${request.requestedHizb}`);
    if (request.requestedJuz != null) manual.push(`جزء ${request.requestedJuz}`);
    if (request.requestedCombined != null) manual.push(`مجتمعة ${request.requestedCombined}`);
    if (manual.length) return manual.join(' + ');

    const all = request.sections?.length
      ? request.sections.map((x: any) => x.section)
      : [request.section];
    return describeSections(all);
  }

  // ==========================================================================
  // قراءة الطلبات
  // ==========================================================================

  async findRequests(user: AuthUser, query: QueryExamRequestsDto) {
    const scope = await this.acl.studentScope(user);
    const search = query.search?.trim();
    const contains = search ? { contains: search, mode: 'insensitive' as const } : undefined;
    const filters: Prisma.ExamRequestWhereInput[] = [];
    if (contains) filters.push({ OR: [
      { student: { fullName: contains } },
      { student: { circle: { name: contains } } },
      { teacher: { user: { fullName: contains } } },
    ] });
    if (query.committeeId) filters.push({ OR: [
      { preferredCommitteeId: query.committeeId }, { exam: { committeeId: query.committeeId } },
    ] });
    if (query.examType) filters.push(query.examType === 'COMBINED'
      ? { OR: [{ combinedStage: { not: null } }, { requestedCombined: { not: null } }] }
      : { combinedStage: null, requestedCombined: null, section: { kind: query.examType } });

    const where: Prisma.ExamRequestWhereInput = {
      student: {
        ...scope,
        deletedAt: null,
      },
      ...(query.status ? { status: query.status } : {}),
      ...(query.studentId ? { studentId: query.studentId } : {}),
      ...(query.sectionId ? { sectionId: query.sectionId } : {}),
      ...((query as { kind?: string }).kind
        ? {
            section: {
              kind: (query as { kind?: any }).kind,
            },
          }
        : {}),
      AND: filters,
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.examRequest.findMany({
        where,
        include: REQUEST_INCLUDE,
        orderBy: {
          createdAt: query.sortOrder || 'asc',
        },
        skip: query.skip,
        take: query.take,
      }),
      this.prisma.examRequest.count({ where }),
    ]);

    return paginate(data, total, query.page, query.limit);
  }

  async requestSummary(user: AuthUser) {
    const scope = await this.acl.studentScope(user);
    const groups = await this.prisma.examRequest.groupBy({
      by: ['status'], where: { student: { ...scope, deletedAt: null } }, _count: { _all: true },
    });
    const counts = Object.fromEntries(groups.map(row => [row.status, row._count._all]));
    return {
      total: groups.reduce((sum, row) => sum + row._count._all, 0),
      pending: counts.PENDING ?? 0,
      accepted: (counts.SCHEDULED ?? 0) + (counts.COMPLETED ?? 0),
      rejected: counts.REJECTED ?? 0, completed: counts.COMPLETED ?? 0,
    };
  }

  async updateRequestNote(actor: AuthUser, id: string, dto: {note:string}) {
    const request = await this.prisma.examRequest.findUnique({where:{id}});
    if (!request) throw new NotFoundException('طلب الاختبار غير موجود');
    if (request.status !== ExamRequestStatus.PENDING) throw new BadRequestException('لا يمكن تعديل طلب بعد جدولته');
    if(request.combinedStage&&actor.role!==Role.ADMIN)throw new ForbiddenException('تعديل طلب المجتمعة متاح للإدارة فقط');
    if (actor.role !== Role.ADMIN && actor.teacherId !== request.teacherId) throw new ForbiddenException('لا يمكنك تعديل هذا الطلب');
    return this.prisma.examRequest.update({where:{id},data:{note:dto.note.trim()||null},include:REQUEST_INCLUDE});
  }

  async findRequest(user: AuthUser, id: string) {
    const request = await this.prisma.examRequest.findUnique({
      where: { id },
      include: REQUEST_INCLUDE,
    });

    if (!request) {
      throw new NotFoundException('طلب الاختبار غير موجود');
    }

    await this.acl.assertStudentAccess(user, request.studentId);

    return request;
  }

  // ==========================================================================
  // رفض / إلغاء الطلب
  // ==========================================================================

  async rejectRequest(actor: AuthUser, id: string, dto: ReviewExamRequestDto) {
    const request = await this.prisma.examRequest.findUnique({
      where: { id },
      include: REQUEST_INCLUDE,
    });

    if (!request) {
      throw new NotFoundException('طلب الاختبار غير موجود');
    }

    if (request.status !== ExamRequestStatus.PENDING) {
      throw new BadRequestException('تم البت في هذا الطلب مسبقاً');
    }

    const updated = await this.prisma.examRequest.update({
      where: { id, status: ExamRequestStatus.PENDING },
      data: {
        status: ExamRequestStatus.REJECTED,
        reviewedById: actor.id,
        reviewedAt: new Date(),
        reviewNote: dto.reviewNote,
      },
      include: REQUEST_INCLUDE,
    });

    await this.notifications.notify({
      userId: request.teacher.user.id,
      type: NotificationType.EXAM_REQUEST,
      title: 'تم رفض طلب الاختبار',
      body: `طلب اختبار ${request.student.fullName} في "${this.requestLabel(request)}"${
        dto.reviewNote ? ` — ${dto.reviewNote}` : ''
      }`,
      link: `/exams/requests/${id}`,
    });

    await this.notifications.notifyStudent(request.studentId, { type: NotificationType.EXAM_REQUEST, title: 'تم رفض طلب الاختبار', body: dto.reviewNote, data: { requestId: id } });
    return updated;
  }

  async cancelRequest(actor: AuthUser, id: string) {
    const request = await this.prisma.examRequest.findUnique({
      where: { id },
      include: {
        teacher: true,
      },
    });

    if (!request) {
      throw new NotFoundException('طلب الاختبار غير موجود');
    }

    if (request.status !== ExamRequestStatus.PENDING) {
      throw new BadRequestException('لا يمكن إلغاء طلب تمت جدولته أو البت فيه');
    }

    const isAuthorized =
      actor.role === Role.ADMIN ||
      actor.teacherId === request.teacherId;

    if (!isAuthorized) {
      throw new ForbiddenException('يمكن إلغاء الطلب من قبل المعلم صاحب الطلب أو اللجنة');
    }

    const updated = await this.prisma.examRequest.update({
      where: { id, status: ExamRequestStatus.PENDING },
      data: {
        status: ExamRequestStatus.CANCELLED,
        reviewedAt: new Date(),
        reviewedById: actor.id,
      },
      include: REQUEST_INCLUDE,
    });
    await this.notifications.notifyMany([updated.teacher.user.id], { type: NotificationType.EXAM_REQUEST, title: 'تم إلغاء طلب الاختبار', link: `/exams/requests/${id}` });
    await this.notifications.notifyRoles([Role.ADMIN], { type: NotificationType.EXAM_REQUEST, title: 'إلغاء طلب اختبار', link: `/exams/requests/${id}` });
    await this.notifications.notifyStudent(updated.studentId, { type: NotificationType.EXAM_REQUEST, title: 'تم إلغاء طلب الاختبار' });
    return updated;
  }

  // ==========================================================================
  // جدولة الاختبار
  // ==========================================================================

  private async sendExamScheduledNotifications(
    request: any,
    exam: any,
    scheduledAt: Date,
    examinerId?: string,
  ) {
    const when = this.formatDateArabic(scheduledAt);
    const notificationPromises: Promise<any>[] = [];

    if (request.student.userId) notificationPromises.push(this.notifications.notify({
      userId: request.student.userId, type: NotificationType.EXAM_SCHEDULED,
      title: 'تم تحديد موعد اختبارك', body: `اختبارك في "${this.requestLabel(request)}" بتاريخ ${when}`,
      link: '/student', data: { examId: exam.id, scheduledAt: scheduledAt.toISOString() },
    }));

    if (request.teacher?.user?.id) {
      notificationPromises.push(
        this.notifications.notify({
          userId: request.teacher.user.id,
          type: NotificationType.EXAM_SCHEDULED,
          title: 'تم تحديد موعد اختبار',
          body: `اختبار ${request.student.fullName} في "${this.requestLabel(request)}" بتاريخ ${when}`,
          link: `/exams/${exam.id}`,
        }),
      );
    }


    if (examinerId) {
      notificationPromises.push(
        this.notifications.notify({
          userId: examinerId,
          type: NotificationType.EXAM_SCHEDULED,
          title: 'تم إسنادك كممتحن',
          body: `اختبار ${request.student.fullName} في "${this.requestLabel(request)}" بتاريخ ${when}`,
          link: `/exams/${exam.id}`,
        }),
      );
    }

    await Promise.all(notificationPromises);
  }

  async scheduleExam(actor: AuthUser, requestId: string, dto: ScheduleExamDto, replay = false) {
    const request = await this.prisma.examRequest.findUnique({
      where: { id: requestId },
      include: REQUEST_INCLUDE,
    });

    if (!request) {
      throw new NotFoundException('طلب الاختبار غير موجود');
    }

    if (request.status !== ExamRequestStatus.PENDING) {
      throw new BadRequestException('هذا الطلب ليس في قائمة الانتظار');
    }

    const committee = await this.prisma.examCommittee.findUnique({where:{id:dto.committeeId}});
    if (!committee) throw new BadRequestException('اختر لجنة اختبار صحيحة');
    const scheduledAt = this.parseDate(committee.heldAt.toISOString());

    if (!replay && scheduledAt.getTime() < Date.now() - 60 * 60 * 1000) {
      throw new BadRequestException('لا يمكن جدولة اختبار في الماضي');
    }

    if (!dto.examinerId) throw new BadRequestException('اختر محفّظًا من اللجنة');
    await this.assertExaminer(dto.examinerId, committee.id);

    const exam = await this.prisma.$transaction(async (tx) => {
      await this.lockStudentExamPath(tx, request.studentId);
      const changed = await tx.examRequest.updateMany({
        where: { id: requestId, status: ExamRequestStatus.PENDING },
        data: { status: ExamRequestStatus.SCHEDULED, reviewedById: actor.id, reviewedAt: new Date() },
      });
      if (!changed.count) throw new ConflictException('لم يعد طلب الاختبار في قائمة الانتظار');
      return tx.exam.create({
        data: {
          requestId,
          committeeId: committee.id,
          combinedStage: request.combinedStage,
          studentId: request.studentId,
          sectionId: request.sectionId,
          examinerId: dto.examinerId || null,
          scheduledAt,
          location: committee.location,
          notes: dto.notes,
          sections: {
            create: (request.sections.length
              ? request.sections.map((s) => s.section.id)
              : [request.sectionId]
            ).map((sectionId) => ({
              sectionId,
            })),
          },
        },
        include: EXAM_INCLUDE,
      });

    });

    await this.sendExamScheduledNotifications(request, exam, scheduledAt, dto.examinerId);

    await this.activity.log({
      userId: actor.id,
      action: 'EXAM_SCHEDULE',
      summary: `جدولة اختبار ${request.student.fullName} في ${this.requestLabel(request)}`,
      entityType: 'Exam',
      entityId: exam.id,
    });

    return exam;
  }

  // ==========================================================================
  // تحديث الاختبار
  // ==========================================================================

  async updateExam(actor: AuthUser, id: string, dto: UpdateExamDto) {
    const exam = await this.prisma.exam.findUnique({
      where: { id },
      include: EXAM_INCLUDE,
    });

    if (!exam) {
      throw new NotFoundException('الاختبار غير موجود');
    }

    if (exam.status === ExamStatus.COMPLETED && actor.role !== Role.ADMIN) {
      throw new BadRequestException('لا يمكن تعديل اختبار مكتمل');
    }

    const reassigned = (dto.examinerId !== undefined && dto.examinerId !== exam.examinerId)
      || (dto.committeeId !== undefined && dto.committeeId !== exam.committeeId);
    if (reassigned) {
      if (exam.score != null || exam.gradedAt) throw new ConflictException('الإسناد ثابت بعد رصد العلامة');
      const examinerId = dto.examinerId ?? exam.examinerId;
      if (!examinerId) throw new BadRequestException('اختر محفّظًا من اللجنة');
      await this.assertExaminer(examinerId, dto.committeeId ?? exam.committeeId);
    }
    const destination = dto.committeeId ? await this.prisma.examCommittee.findUnique({where:{id:dto.committeeId}}) : null;
    if (dto.committeeId && !destination) throw new NotFoundException('اللجنة الجديدة غير موجودة');

    const updated = await this.prisma.exam.update({
      where: { id },
      data: {
        scheduledAt: dto.scheduledAt ? this.parseDate(dto.scheduledAt) : destination?.heldAt,
        committeeId: destination?.id,
        examinerId: dto.examinerId,
        location: dto.location ?? destination?.location,
        status: dto.status,
        notes: dto.notes,
      },
      include: EXAM_INCLUDE,
    });

    if (dto.status === ExamStatus.CANCELLED && exam.requestId) {
      await this.prisma.examRequest.update({
        where: { id: exam.requestId },
        data: {
          status: ExamRequestStatus.CANCELLED,
        },
      });
    }

    if (dto.status === ExamStatus.CANCELLED && exam.status !== ExamStatus.CANCELLED) {
      await this.notifications.notifyStudent(updated.studentId, { type: NotificationType.EXAM_REQUEST,
        title: 'تم إلغاء اختبارك', body: dto.notes, data: { examId: updated.id } });
      if (updated.request?.teacher?.user?.id) await this.notifications.notify({ userId: updated.request.teacher.user.id,
        type: NotificationType.EXAM_REQUEST, title: 'تم إلغاء الاختبار', link: `/exams/${id}` });
    }

    if ((dto.scheduledAt || dto.location !== undefined) && updated.status === ExamStatus.SCHEDULED) {
      await this.notifications.notifyStudent(updated.studentId, { type: NotificationType.EXAM_SCHEDULED,
        title: 'تم تعديل موعد اختبارك', body: `موعد اختبارك الجديد: ${this.formatDateArabic(updated.scheduledAt)}${updated.location ? ` — ${updated.location}` : ''}`,
        data: { examId: updated.id, scheduledAt: updated.scheduledAt.toISOString() } });
    }
    return updated;
  }

  // ==========================================================================
  // رصد النتائج
  // ==========================================================================

  private validateExamForResult(exam: any, actor: AuthUser) {
    if (exam.status === ExamStatus.COMPLETED && actor.role !== Role.ADMIN && actor.role !== Role.TEACHER) {
      throw new ForbiddenException('تصحيح النتيجة المنشورة متاح للإدارة فقط');
    }
    if (exam.status === ExamStatus.CANCELLED) {
      throw new BadRequestException('هذا الاختبار ملغى');
    }
  }

  private async updateExamResult(
    tx: any,
    examId: string,
    dto: RecordResultDto,
    passed: boolean,
    evaluation: string,
    actor: AuthUser,
    previousGrading?: Prisma.JsonValue,
    assignment?: { examinerId: string; committeeId: string | null },
  ) {
    const metadata=(previousGrading as any)?.adminCombinedMilestone;
    const grading=dto.tajweed!==undefined?calculateExamGrade({mistakes:dto.mistakes??0,alerts:dto.alerts??0,mistakePenalty:dto.mistakePenalty??1,alertPenalty:dto.alertPenalty??0.5,tajweed:dto.tajweed}):null;
    const savedGrading=metadata?{...grading,adminCombinedMilestone:{...metadata,status:'COMPLETED'}}:grading??Prisma.DbNull;
    return tx.exam.update({
      where: { id: examId, ...assignment },
      data: {
        score: dto.score,
        evaluation,
        mistakes: dto.mistakes ?? null,
        grading: savedGrading,
        result: passed ? ExamResult.PASSED : ExamResult.FAILED,
        status: ExamStatus.COMPLETED,
        notes: dto.notes,
        gradedById: actor.id,
        gradedAt: new Date(),
      },
      include: EXAM_INCLUDE,
    });
  }

  private async updateRequestStatus(tx: any, requestId: string) {
    return tx.examRequest.update({
      where: { id: requestId },
      data: {
        status: ExamRequestStatus.COMPLETED,
      },
    });
  }

  private async updateStudentMemorization(tx: any, studentId: string) {
    const passedExams = await tx.exam.findMany({
      where: {
        studentId, combinedStage:null,
        status: ExamStatus.COMPLETED,
        result: ExamResult.PASSED,
      },
      select: {
        sectionId: true,
        sections: {
          select: {
            sectionId: true,
          },
        },
      },
    });

    const active = await tx.examSection.findMany({
      where: { isActive: true },
      select: { id: true, kind: true },
    });

    const activeIds = new Set(active.map((x: any) => x.id));
    const activeHizbIds = new Set(active.filter((x: any) => x.kind === 'HIZB').map((x: any) => x.id));

    const passedSections = new Set<string>(
      passedExams
        .flatMap((e: any) => [
          e.sectionId,
          ...e.sections.map((x: any) => x.sectionId),
        ])
        .filter((id: string) => activeIds.has(id)),
    );
    const manualRecords = await tx.examMilestoneRecord.findMany({
      where: { studentId },
      select: { sectionId: true, status: true, result: true },
    });
    manualRecords.forEach((record: any) => {
      if (!activeIds.has(record.sectionId)) return;
      if (record.status === 'COMPLETED' && record.result !== ExamResult.FAILED) {
        passedSections.add(record.sectionId);
      } else {
        passedSections.delete(record.sectionId);
      }
    });

    await tx.student.update({
      where: { id: studentId },
      data: {
        memorizedParts: Math.min(
          30,
          exactJuzFromHizb([...passedSections].filter((id) => activeHizbIds.has(id)).length),
        ),
      },
    });
  }

  private async sendResultNotifications(
    exam: any,
    updated: any,
    passed: boolean,
    score: number,
  ) {
    const title = passed ? 'نتيجة اختبار: ناجح' : 'نتيجة اختبار: لم يجتز';
    const evaluation = evaluationFromScore(score);
    const body = `${exam.student.fullName} — "${this.examLabel(exam)}" بدرجة ${score} من 100 (${EVALUATION_LABELS[evaluation]})`;

    const recipients: { userId: string; link: string }[] = [];

    if (exam.request?.teacher?.user?.id) {
      recipients.push({
        userId: exam.request.teacher.user.id,
        link: `/exams/${exam.id}`,
      });
    }


    const studentAccount = await this.prisma.student.findUnique({ where: { id: exam.studentId }, select: { userId: true } });
    if (studentAccount?.userId) recipients.push({ userId: studentAccount.userId, link: '/student' });
    const seen = new Set<string>();
    const notificationPromises: Promise<any>[] = [];

    for (const recipient of recipients) {
      if (seen.has(recipient.userId)) continue;
      seen.add(recipient.userId);

      notificationPromises.push(
        this.notifications.notify({
          userId: recipient.userId,
          type: NotificationType.EXAM_RESULT,
          title,
          body,
          link: recipient.link,
          data: {
            examId: exam.id,
            passed,
            score,
          },
        }),
      );
    }

    await Promise.all(notificationPromises);
  }

  async recordResult(actor: AuthUser, id: string, dto: RecordResultDto) {
    if (![Role.ADMIN, Role.TEACHER].includes(actor.role as any)) throw new ForbiddenException('غير مصرح برصد النتائج');
    const exam = await this.prisma.exam.findUnique({
      where: { id },
      include: EXAM_INCLUDE,
    });

    if (!exam) {
      throw new NotFoundException('الاختبار غير موجود');
    }

    if (actor.role === Role.TEACHER) {
      if (exam.examinerId !== actor.id || !exam.committeeId) throw new ForbiddenException();
      await this.assertExaminer(actor.id, exam.committeeId);
    }
    this.validateExamForResult(exam, actor);
    if(dto.tajweed!==undefined){
      const savedGrading=exam.grading as any;
      const penalties=exam.status===ExamStatus.COMPLETED&&typeof savedGrading?.mistakePenalty==='number'&&typeof savedGrading?.alertPenalty==='number'
        ?{mistakePenalty:savedGrading.mistakePenalty,alertPenalty:savedGrading.alertPenalty}
        :exam.committeeId?await this.committeeGradingSettings(exam.committeeId):await this.gradingSettings();
      dto.mistakePenalty=penalties.mistakePenalty;dto.alertPenalty=penalties.alertPenalty;
      try{dto.score=calculateExamGrade({mistakes:dto.mistakes??0,alerts:dto.alerts??0,...penalties,tajweed:dto.tajweed}).score;}
      catch{throw new BadRequestException('قيمة رصد العلامات غير صالحة');}
    }

    const examSections = exam.sections.length
      ? exam.sections.map((entry) => entry.section)
      : [exam.section];
    if (examSections.length > 1 && !exam.combinedStage && dto.tajweed === undefined) {
      if (!dto.sectionScores || dto.sectionScores.length !== examSections.length) {
        throw new BadRequestException('يجب إدخال علامة مستقلة لكل حزب وجزء في الاختبار المجمع');
      }
      const submittedIds = new Set(dto.sectionScores.map((entry) => entry.sectionId));
      if (examSections.some((section) => !submittedIds.has(section.id))) {
        throw new BadRequestException('يجب إدخال علامة لكل مقرر في هذا الاختبار دون تكرار أو حذف');
      }
    }

    const scoreBySection = new Map((dto.sectionScores ?? []).map((entry) => [entry.sectionId, entry.score]));
    const sectionScores = examSections.map((section) => ({
      section,
      score: scoreBySection.get(section.id) ?? dto.score,
    }));
    const overallScore = sectionScores.length > 1 && dto.tajweed === undefined
      ? Math.round(sectionScores.reduce((sum, entry) => sum + entry.score, 0) / sectionScores.length * 100) / 100
      : dto.score;
    const resultDto = { ...dto, score: overallScore };
    const passed = overallScore >= 80;
    const evaluation = evaluationFromScore(overallScore);

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await this.updateExamResult(
        tx,
        id,
        resultDto,
        passed,
        evaluation,
        actor,
        exam.grading,
        actor.role === Role.TEACHER ? { examinerId: actor.id, committeeId: exam.committeeId } : undefined,
      );

      for (const entry of exam.combinedStage ? [] : sectionScores) {
        const sectionPassed = entry.score >= 80;
        await tx.examMilestoneRecord.upsert({
          where: { studentId_sectionId: { studentId: exam.studentId, sectionId: entry.section.id } },
          create: {
            studentId: exam.studentId,
            sectionId: entry.section.id,
            status: 'COMPLETED',
            result: sectionPassed ? ExamResult.PASSED : ExamResult.FAILED,
            score: entry.score,
            examDate: exam.scheduledAt,
            examinerName: exam.examiner?.fullName ?? null,
            updatedById: actor.id,
          },
          update: {
            status: 'COMPLETED',
            result: sectionPassed ? ExamResult.PASSED : ExamResult.FAILED,
            score: entry.score,
            examDate: exam.scheduledAt,
            examinerName: exam.examiner?.fullName ?? null,
            updatedById: actor.id,
          },
        });
      }

      if (exam.requestId) {
        await this.updateRequestStatus(tx, exam.requestId);
      }

      await this.updateStudentMemorization(tx, exam.studentId);

      return result;
    });

    await this.sendResultNotifications(exam, updated, passed, overallScore);

    await this.activity.log({
      userId: actor.id,
      action: exam.status===ExamStatus.COMPLETED?'EXAM_RESULT_CORRECTION':'EXAM_RESULT',
      summary: `${exam.status===ExamStatus.COMPLETED?`تصحيح النتيجة السابقة ${exam.score} — `:``}رصد نتيجة اختبار ${exam.student.fullName} في ${this.examLabel(exam)}: ${overallScore} (${EVALUATION_LABELS[evaluation]})`,
      entityType: 'Exam',
      entityId: id,
    });

    return updated;
  }

  // ==========================================================================
  // تسجيل الغياب
  // ==========================================================================

  async markAbsent(actor: AuthUser, id: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id },
    });

    if (!exam) {
      throw new NotFoundException('الاختبار غير موجود');
    }

    if (exam.status !== ExamStatus.SCHEDULED) {
      throw new BadRequestException('يمكن تسجيل الغياب للاختبارات المجدولة فقط');
    }

    const updated = await this.prisma.exam.update({
      where: { id },
      data: {
        status: ExamStatus.ABSENT,
        gradedById: actor.id,
        gradedAt: new Date(),
      },
      include: EXAM_INCLUDE,
    });

    if (exam.requestId) {
      await this.prisma.examRequest.update({
        where: { id: exam.requestId },
        data: {
          status: ExamRequestStatus.COMPLETED,
        },
      });
    }

    await this.notifications.notifyStudent(exam.studentId, { type: NotificationType.EXAM_RESULT,
      title: 'تم تسجيل غيابك عن الاختبار', data: { examId: id } });
    return updated;
  }

  // ==========================================================================
  // قراءة الاختبارات
  // ==========================================================================

  async findExams(user: AuthUser, query: QueryExamsDto) {
    const scope = await this.acl.studentScope(user);

    const assignment: Prisma.ExamWhereInput = {
      examinerId: user.id, committeeId: { not: null },
      committee: { members: { array_contains: [{ userId: user.id }] } },
    };
    const where: Prisma.ExamWhereInput = {
      ...(query.committeeId ? {committeeId:query.committeeId} : {}),
      student: { deletedAt: null },
      AND: user.role === Role.TEACHER
        ? [query.committeeId ? assignment : { OR: [{ student: scope }, assignment] }]
        : [{ student: scope }],
      ...(query.search
        ? {
            OR: [
              {
                student: {
                  ...scope,
                  deletedAt: null,
                  fullName: {
                    contains: query.search,
                    mode: 'insensitive',
                  },
                },
              },
              {
                student: {
                  ...scope,
                  deletedAt: null,
                  code: {
                    contains: query.search,
                    mode: 'insensitive',
                  },
                },
              },
              {
                section: {
                  name: {
                    contains: query.search,
                    mode: 'insensitive',
                  },
                },
              },
              {
                sections: {
                  some: {
                    section: {
                      name: {
                        contains: query.search,
                        mode: 'insensitive',
                      },
                    },
                  },
                },
              },
              {
                examiner: {
                  fullName: {
                    contains: query.search,
                    mode: 'insensitive',
                  },
                },
              },
            ],
          }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.studentId ? { studentId: query.studentId } : {}),
      ...(query.sectionId ? { sectionId: query.sectionId } : {}),
      ...(query.examinerId ? { examinerId: query.examinerId } : {}),
      ...(query.from || query.to
        ? {
            scheduledAt: {
              ...(query.from ? { gte: this.parseDate(query.from) } : {}),
              ...(query.to ? { lte: this.parseDate(query.to) } : {}),
            },
          }
        : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.exam.findMany({
        where,
        include: EXAM_INCLUDE,
        orderBy: {
          scheduledAt: query.sortOrder || 'desc',
        },
        skip: query.skip,
        take: query.take,
      }),
      this.prisma.exam.count({ where }),
    ]);

    return paginate(data, total, query.page, query.limit);
  }

  async findExam(user: AuthUser, id: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id },
      include: EXAM_INCLUDE,
    });

    if (!exam) {
      throw new NotFoundException('الاختبار غير موجود');
    }

    const assigned = user.role === Role.TEACHER && exam.examinerId === user.id
      && Array.isArray(exam.committee?.members)
      && exam.committee.members.some(member => (member as { userId?: string } | null)?.userId === user.id);
    if (!assigned) await this.acl.assertStudentAccess(user, exam.studentId);

    return exam;
  }

  async upcoming(user: AuthUser, days = 30) {
    const scope = await this.acl.studentScope(user);

    const until = new Date();
    until.setDate(until.getDate() + days);

    return this.prisma.exam.findMany({
      where: {
        student: {
          ...scope,
          deletedAt: null,
        },
        status: ExamStatus.SCHEDULED,
        scheduledAt: {
          gte: new Date(),
          lte: until,
        },
      },
      include: EXAM_INCLUDE,
      orderBy: {
        scheduledAt: 'asc',
      },
      take: 50,
    });
  }

  async stats(user: AuthUser) {
    const scope = await this.acl.studentScope(user);

    const studentFilter = {
      student: {
        ...scope,
        deletedAt: null,
      },
    };

    const [pendingRequests, scheduled, completed, passed, failed] = await Promise.all([
      this.prisma.examRequest.count({
        where: {
          ...studentFilter,
          status: ExamRequestStatus.PENDING,
        },
      }),
      this.prisma.exam.count({
        where: {
          ...studentFilter,
          status: ExamStatus.SCHEDULED,
        },
      }),
      this.prisma.exam.count({
        where: {
          ...studentFilter,
          status: ExamStatus.COMPLETED,
        },
      }),
      this.prisma.exam.count({
        where: {
          ...studentFilter,
          status: ExamStatus.COMPLETED,
          result: ExamResult.PASSED,
        },
      }),
      this.prisma.exam.count({
        where: {
          ...studentFilter,
          status: ExamStatus.COMPLETED,
          result: ExamResult.FAILED,
        },
      }),
    ]);

    return {
      pendingRequests,
      scheduled,
      completed,
      passed,
      failed,
      passRate: completed ? Math.round((passed / completed) * 100) : 0,
    };
  }

  // ==========================================================================
  // الممتحنين
  // ==========================================================================

  examiners() {
    return this.prisma.user.findMany({
      where: {
        role: {
          in: [Role.TEACHER],
        },
        isActive: true,
        deletedAt: null,
      },
      select: {
        id: true,
        fullName: true,
        role: true,
      },
      orderBy: {
        fullName: 'asc',
      },
    });
  }

  // ==========================================================================
  // المساعدين (Helpers)
  // ==========================================================================

  private async assertExaminer(userId: string, committeeId?: string | null) {
    const committee = committeeId ? await this.prisma.examCommittee.findUnique({ where: { id: committeeId } }) : null;
    if (!Array.isArray(committee?.members) || !committee.members.some(member => (member as { userId?: string } | null)?.userId === userId)) {
      throw new ForbiddenException('المحفّظ غير معيّن في اللجنة');
    }
    const examiner = await this.prisma.user.findFirst({
      where: {
        id: userId,
        deletedAt: null,
        isActive: true,
        role: {
          in: [Role.TEACHER],
        },
      },
    });

    if (!examiner) {
      throw new BadRequestException('الممتحن المحدد غير صالح');
    }
  }

  private async resolveTeacherId(actor: AuthUser, circleId: string) {
    if (actor.role === Role.TEACHER && actor.teacherId) {
      return actor.teacherId;
    }

    const primary = await this.prisma.circleTeacher.findFirst({
      where: {
        circleId,
        role: 'PRIMARY',
        endedAt: null,
      },
      select: {
        teacherId: true,
      },
    });

    if (primary) {
      return primary.teacherId;
    }

    const any = await this.prisma.circleTeacher.findFirst({
      where: {
        circleId,
        endedAt: null,
      },
      select: {
        teacherId: true,
      },
    });

    if (!any) {
      throw new BadRequestException('لا يوجد معلم مسند لهذه الحلقة');
    }

    return any.teacherId;
  }
}
