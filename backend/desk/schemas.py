from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, StringConstraints

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Role = Literal["owner", "admin", "accountant", "client"]
Stage = Literal["extracting", "indexing"]


class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=256)


class Register(Login):
    name: Name | None = None
    full_name: Name | None = None


class User(BaseModel):
    id: UUID
    email: str
    name: str


class Auth(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: User


class Named(BaseModel):
    name: Name


class Firm(Named):
    id: UUID
    role: Role


class Client(Named):
    id: UUID
    firm_id: UUID
    index_version: int


class Member(User):
    user_id: UUID
    role: Role
    client_ids: list[UUID]


class Grant(BaseModel):
    email: EmailStr | None = None
    user_id: UUID | None = None
    role: Literal["admin", "accountant", "client"] | None = None


class Document(BaseModel):
    id: UUID
    filename: str
    status: Literal["queued", "extracting", "indexing", "ready", "failed"]
    page_count: int | None
    failure_stage: Stage | None
    error: str | None
    created_at: datetime


class Upload(Document):
    duplicate: bool = False


class Job(BaseModel):
    document_id: UUID
    stage: Stage
    attempts: int
    available: datetime | None
    until: datetime | None
    last_error: str | None


Box = tuple[float, float, float, float]


class Anchor(BaseModel):
    document_id: UUID
    page: int
    bbox: Box | None
    anchor: str


class Warning(Anchor):
    message: str
    crop: str | None = None


class Line(Anchor):
    text: str
    cells: list[str]
    confidence: float | None = None
    engine: str | None = None
    preprocessing: list[str] | None = None
    recovery_attempts: int = 0
    original_ocr: str | None = None
    obscured: bool = False


class Table(BaseModel):
    header: Line
    rows: list[Line]


class Page(BaseModel):
    page: int
    method: Literal["native", "ocr", "mixed"]
    text: str
    lines: list[Line]
    tables: list[Table]
    quality: dict[str, float] | None = None


class Item(Anchor):
    description: str
    quantity: str | None
    unit_price: str | None
    amount: str | None


class FieldValue(Anchor):
    value: str


class Invoice(BaseModel):
    fields: dict[str, FieldValue] = Field(default_factory=dict)
    vendor: str | None = None
    invoice_number: str | None = None
    date: str | None = None
    currency: str | None = None
    buyer: str | None = None
    manufacturer: str | None = None
    supplier_gstin: str | None = None
    registrant: str | None = None
    registrant_gstin: str | None = None
    original_invoice: str | None = None
    line_items: list[Item]
    subtotal: str | None = None
    tax: str | None = None
    handling: str | None = None
    total: str | None = None
    row_sum: str | None = None
    difference: str | None = None
    sources: dict[str, Anchor]


class Extraction(BaseModel):
    document_id: UUID
    pages: list[Page]
    invoice: Invoice
    warnings: list[Warning]


class Question(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)]
    document_id: UUID | None = None


class Citation(BaseModel):
    document_id: UUID
    filename: str
    page: int
    passage: str
    context: str
    bbox: Box | None


class Answer(BaseModel):
    answer: str
    citations: list[Citation]
    cache_hit: bool
    index_version: int


class History(Question, Answer):
    id: UUID
    created_at: datetime
