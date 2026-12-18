"""Bounded text extraction from open-access PDFs on supported repositories."""
import re
from time import monotonic
from urllib.parse import urljoin, urlsplit

import httpx
import pymupdf


PDF_HOSTS = {
    "arxiv.org", "export.arxiv.org", "pmc.ncbi.nlm.nih.gov",
    "europepmc.org", "www.ebi.ac.uk", "journals.plos.org",
    "openaccess.thecvf.com", "aclanthology.org",
}
MAX_PDF_BYTES = 5 * 1024 * 1024
MAX_PAGES = 16


class PdfRetrievalError(ValueError):
    """PDF rejection with a message safe to show in the execution trace."""


def supported_pdf_url(url):
    """Check whether the URL is allowed by the PDF downloader."""
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == "https" and parsed.hostname in PDF_HOSTS
                and parsed.username is None and parsed.password is None and parsed.port in (None, 443))
    except ValueError:
        return False


def download_pdf(url):
    """Fetch a PDF while enforcing redirect and download limits."""
    deadline = monotonic() + 10
    with httpx.Client(timeout=5, trust_env=False) as client:
        for _ in range(3):
            if not supported_pdf_url(url):
                raise PdfRetrievalError("Unsupported PDF host")
            if monotonic() > deadline:
                raise TimeoutError("PDF download timed out")
            with client.stream("GET", url, headers={"Accept": "application/pdf"}) as response:
                if response.is_redirect:
                    location = response.headers.get("Location")
                    if not location:
                        raise PdfRetrievalError("PDF redirect has no destination")
                    url = urljoin(url, location)
                    continue
                response.raise_for_status()
                content = bytearray()
                for chunk in response.iter_bytes(chunk_size=65536):
                    if monotonic() > deadline:
                        raise TimeoutError("PDF download timed out")
                    content.extend(chunk)
                    if len(content) > MAX_PDF_BYTES:
                        raise PdfRetrievalError("PDF exceeds the 5 MiB download limit")
                if not content.startswith(b"%PDF-"):
                    raise PdfRetrievalError("Repository returned a non-PDF response")
                return bytes(content)
    raise PdfRetrievalError("PDF redirected too many times")


def read_pdf(url, terms, select_excerpt):
    """Keep at most two relevant excerpts with one-based PDF page numbers."""
    ranked = []
    content = download_pdf(url)
    try:
        with pymupdf.open(stream=content, filetype="pdf") as document:
            if document.needs_pass:
                raise PdfRetrievalError("PDF is encrypted")
            for index in range(min(document.page_count, MAX_PAGES)):
                text = " ".join(document[index].get_text(sort=True).split())[:12000]
                excerpt = select_excerpt(text, terms)
                score = len(terms.intersection(re.findall(r"\w{4,}", excerpt.lower())))
                if score and len(excerpt) >= 60:
                    ranked.append((score, index+1, excerpt))
    except (pymupdf.FileDataError, RuntimeError) as exc:
        raise PdfRetrievalError("PDF could not be read") from exc
    ranked.sort(key=lambda item: (-item[0], item[1]))
    return [{"page": page, "text": text} for _, page, text in ranked[:2]]
