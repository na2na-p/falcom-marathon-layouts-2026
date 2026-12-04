{{- define "falcom-marathon-layouts.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "falcom-marathon-layouts.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "falcom-marathon-layouts.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "falcom-marathon-layouts.labels" -}}
helm.sh/chart: {{ include "falcom-marathon-layouts.chart" . }}
{{ include "falcom-marathon-layouts.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "falcom-marathon-layouts.selectorLabels" -}}
app.kubernetes.io/name: {{ include "falcom-marathon-layouts.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/* tag 未指定時は Chart.appVersion を採用する */}}
{{- define "falcom-marathon-layouts.image" -}}
{{- $tag := .Values.image.tag | default .Chart.AppVersion -}}
{{- printf "%s:%s" .Values.image.repository $tag }}
{{- end }}

{{- define "falcom-marathon-layouts.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "falcom-marathon-layouts.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{- define "falcom-marathon-layouts.validateMetricsPort" -}}
{{- if .Values.metrics.enabled -}}
{{- if eq (float64 .Values.metrics.port) (float64 .Values.service.port) -}}
{{- fail "metrics.port は Service に公開される service.port と異なるポートにしてください" -}}
{{- end -}}
{{- if and .Values.bgm.enabled (eq (float64 .Values.metrics.port) (float64 .Values.bgm.pcmWsPort)) -}}
{{- fail "metrics.port は Service に公開される bgm.pcmWsPort と異なるポートにしてください" -}}
{{- end -}}
{{- end -}}
{{- end -}}
