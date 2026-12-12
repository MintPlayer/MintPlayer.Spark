using MintPlayer.Spark.Abstractions.Storage;
using Raven.Client.Documents.Conventions;

namespace MintPlayer.Spark.Tests.Storage;

/// <summary>
/// The stores without naming conventions of their own name a collection as RavenDB does (#777). Before, an already
/// plural type name took a second plural: CodeCoverage's <c>FormatRuns</c> became the table <c>FormatRunses</c>, which
/// refused every <c>FormatRuns/…</c> id RavenDB's collection holds.
/// </summary>
public class SparkCollectionNamesTests
{
    [Theory]
    [InlineData(typeof(Names.FormatRuns))]
    [InlineData(typeof(Names.CommitGraphMetrics))]
    [InlineData(typeof(Names.Settings))]
    [InlineData(typeof(Names.News))]
    [InlineData(typeof(Names.Series))]
    [InlineData(typeof(Names.Information))]
    [InlineData(typeof(Names.ProjectInformation))]
    [InlineData(typeof(Names.Analysis))]
    [InlineData(typeof(Names.Axis))]
    [InlineData(typeof(Names.Datum))]
    [InlineData(typeof(Names.Child))]
    [InlineData(typeof(Names.Index))]
    [InlineData(typeof(Names.Matrix))]
    [InlineData(typeof(Names.Quiz))]
    [InlineData(typeof(Names.Mouse))]
    [InlineData(typeof(Names.Wife))]
    [InlineData(typeof(Names.Half))]
    [InlineData(typeof(Names.Leaf))]
    [InlineData(typeof(Names.Medium))]
    [InlineData(typeof(Names.Tomato))]
    [InlineData(typeof(Names.Virus))]
    [InlineData(typeof(Names.Person))]
    [InlineData(typeof(Names.Salesman))]
    [InlineData(typeof(Names.Status))]
    [InlineData(typeof(Names.Bus))]
    [InlineData(typeof(Names.Address))]
    [InlineData(typeof(Names.Category))]
    [InlineData(typeof(Names.Day))]
    [InlineData(typeof(Names.Box))]
    [InlineData(typeof(Names.Church))]
    [InlineData(typeof(Names.DependencyUpdateRunData))]
    [InlineData(typeof(Names.Book))]
    public void A_type_is_named_as_RavenDB_names_it(Type type)
        => SparkCollectionNames.Of(type).Should().Be(DocumentConventions.DefaultGetCollectionName(type));

    /// <summary>Types named for the inflector's rules: only their names matter.</summary>
    public static class Names
    {
        public class FormatRuns;
        public class CommitGraphMetrics;
        public class Settings;
        public class News;
        public class Series;
        public class Information;
        public class ProjectInformation;
        public class Analysis;
        public class Axis;
        public class Datum;
        public class Child;
        public class Index;
        public class Matrix;
        public class Quiz;
        public class Mouse;
        public class Wife;
        public class Half;
        public class Leaf;
        public class Medium;
        public class Tomato;
        public class Virus;
        public class Person;
        public class Salesman;
        public class Status;
        public class Bus;
        public class Address;
        public class Category;
        public class Day;
        public class Box;
        public class Church;
        public class DependencyUpdateRunData;
        public class Book;
    }
}
