1. [Documentation](https://go.dev/doc/)
2. [Effective Go](https://go.dev/doc/effective_go)

# Effective Go

**Note:** This document was written for Go's release in 2009 and
is not actively updated. While it remains a good guide for using the core language,
it does not cover significant changes to the language (generics), ecosystem (modules),
or libraries added since. See [issue 28782](https://go.dev/issue/28782) for context.
For a complete list of changes,
see the [release notes](https://go.dev/doc/devel/release).

## Introduction [¶](https://go.dev/doc/effective_go\#introduction)

Go is an open-source programming language that focuses on simplicity, reliability,
and efficiency, specifically designed to make it easy to build software at scale.
Although it borrows ideas from existing languages,
it has unusual properties that make effective Go programs
different in character from programs written in its relatives.
A straightforward translation of a C++ or Java program into Go
is unlikely to produce a satisfactory result—Java programs
are written in Java, not Go.
On the other hand, thinking about the problem from a Go
perspective could produce a successful but quite different
program.
In other words,
to write Go well, it's important to understand its properties
and idioms.
It's also important to know the established conventions for
programming in Go, such as naming, formatting, program
construction, and so on, so that programs you write
will be easy for other Go programmers to u

[truncated]
