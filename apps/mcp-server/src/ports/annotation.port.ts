import type { AnnotateGrafanaIncidentRequest } from '@zeromttr/contracts';
export type AnnotationRequest = AnnotateGrafanaIncidentRequest;

export interface AnnotationReceipt {
  id: number;
  message: string;
}

export interface AnnotationPort {
  createAnnotation(req: AnnotationRequest): Promise<AnnotationReceipt>;
}
