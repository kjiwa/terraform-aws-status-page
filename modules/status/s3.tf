# Static shell for the page, served from a private bucket through OAC.

resource "aws_s3_bucket" "status_assets" {
  bucket = var.bucket_name

  tags = {
    Name = "${var.name_prefix}-status-assets"
  }
}

resource "aws_s3_bucket_public_access_block" "status_assets" {
  bucket = aws_s3_bucket.status_assets.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "status_assets" {
  bucket = aws_s3_bucket.status_assets.id

  versioning_configuration {
    status = "Enabled"
  }
}

# SSE-S3, not a CMK: CloudFront reads through OAC without a KMS grant, and the
# objects are the page shell every visitor downloads.
#trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "status_assets" {
  bucket = aws_s3_bucket.status_assets.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Scoped to the CloudFront service principal AND the consumer's distribution
# ARN, so block_public_policy accepts the policy.
data "aws_iam_policy_document" "status_assets_read" {
  statement {
    sid       = "AllowCloudFrontRead"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.status_assets.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [var.distribution_arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.status_assets.arn, "${aws_s3_bucket.status_assets.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "status_assets" {
  bucket = aws_s3_bucket.status_assets.id
  policy = data.aws_iam_policy_document.status_assets_read.json
}

locals {
  font_files = {
    for font in var.fonts :
    "${local.shell_key_prefix}/fonts/${replace(lower(font.family), "/[^a-z0-9]+/", "-")}-${font.weight}.woff2" => font
  }

  font_faces = join("", [
    for key, font in local.font_files :
    "@font-face{font-family:\"${font.family}\";font-weight:${font.weight};font-display:swap;src:url(\"/${key}\") format(\"woff2\")}"
  ])

  shell_file = "${path.module}/dist/status.html"
  # Null without fonts, which uploads the built file itself.
  shell_html = length(var.fonts) == 0 ? null : replace(file(local.shell_file), "</head>", "<style>${local.font_faces}</style></head>")
}

# The short cache_control is load-bearing: CachingOptimized's 24-hour
# default_ttl applies only when the origin sends no cache header, and
# Terraform issues no invalidation of its own, so a new shell or config would
# otherwise stay invisible at the edge for a day.
resource "aws_s3_object" "status_shell" {
  bucket        = aws_s3_bucket.status_assets.id
  key           = "${local.shell_key_prefix}/index.html"
  source        = local.shell_html == null ? local.shell_file : null
  content       = local.shell_html
  etag          = local.shell_html == null ? filemd5(local.shell_file) : md5(local.shell_html)
  content_type  = "text/html"
  cache_control = "public, max-age=60"
}

resource "aws_s3_object" "status_icon" {
  bucket        = aws_s3_bucket.status_assets.id
  key           = "${local.shell_key_prefix}/icon.svg"
  content       = coalesce(var.icon_svg, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"0\" height=\"0\"/>")
  content_type  = "image/svg+xml"
  cache_control = "public, max-age=60"
}

resource "aws_s3_object" "status_suite_css" {
  count = var.suite_css == null ? 0 : 1

  bucket        = aws_s3_bucket.status_assets.id
  key           = "${local.shell_key_prefix}/suite.css"
  content       = var.suite_css
  content_type  = "text/css"
  cache_control = "public, max-age=60"
}

resource "aws_s3_object" "status_fonts" {
  for_each = local.font_files

  bucket         = aws_s3_bucket.status_assets.id
  key            = each.key
  content_base64 = each.value.woff2_base64
  content_type   = "font/woff2"
  cache_control  = "public, max-age=3600"
}

resource "aws_s3_object" "status_config" {
  bucket        = aws_s3_bucket.status_assets.id
  key           = "${local.shell_key_prefix}/config.js"
  content       = var.config_js
  content_type  = "application/javascript"
  cache_control = "public, max-age=60"
}
