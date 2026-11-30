# HTTPS without a domain (T27b, decided 2026-11-24): CloudFront's default *.cloudfront.net certificate, in front of
# the internal load balancer through a VPC origin, so the load balancer has no public address and the CloudFront to
# load balancer hop stays inside AWS. Caching is off and every viewer header except Host is forwarded (an API, not a
# website); HTTP is redirected to HTTPS here, which is why the API's own redirect is off (Https__Redirect=false).
#
# Since T43 (decided 2026-11-30) the same distribution also serves the web app from S3 (web.tf), so the app and the API
# share one origin (ADR 0012): /v1/* and /health go to the API with the settings above; everything else is the app.
# The resource keeps its name "api" so the existing distribution, and its address, is updated rather than replaced.

resource "aws_cloudfront_vpc_origin" "api" {
  vpc_origin_endpoint_config {
    name                   = "${local.name}-api"
    arn                    = aws_lb.api.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "http-only"
    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_cloudfront_distribution" "api" {
  enabled         = true
  comment         = "${local.name} app and API"
  price_class     = "PriceClass_100"
  is_ipv6_enabled = true
  http_version    = "http2and3"

  origin {
    origin_id   = "api"
    domain_name = aws_lb.api.dns_name
    vpc_origin_config {
      vpc_origin_id = aws_cloudfront_vpc_origin.api.id
    }
  }

  origin {
    origin_id                = "web"
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  # The API: every method, no caching, every viewer header but Host.
  dynamic "ordered_cache_behavior" {
    for_each = ["/v1/*", "/health"]
    content {
      path_pattern             = ordered_cache_behavior.value
      target_origin_id         = "api"
      viewer_protocol_policy   = "redirect-to-https"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
      origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
      compress                 = true
    }
  }

  # The app: cached as each file's Cache-Control says (deploy.sh sets it), client-side routes rewritten to
  # /index.html (functions/spa-rewrite.js), with the security headers (web.tf).
  default_cache_behavior {
    target_origin_id           = "web"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id
    compress                   = true

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa_rewrite.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

locals {
  api_url      = "https://${aws_cloudfront_distribution.api.domain_name}"
  app_base_url = var.app_base_url != "" ? var.app_base_url : local.api_url
}
